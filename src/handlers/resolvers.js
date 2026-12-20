/**
 * Custom UI resolvers (issue panel + global page). Contract: docs/ARCHITECTURE.md section 5.
 * Every resolver returns { ok: true, data } or { ok: false, error: { code, message } }.
 */
import ResolverModule from '@forge/resolver';

// Works with both the Forge bundler (default = class) and plain Node ESM/CJS interop (default = module.exports).
const Resolver = ResolverModule.default || ResolverModule;
import { adf, changeRevision, DEFAULT_CONFIG, riskyRegex } from '../domain/index.js';
import { AppError, ErrorCodes, deadline, mapLimitSettled, toErrorInfo, withTimeout, log, logError } from '../services/http.js';
import * as jira from '../services/jira.js';
import * as confluence from '../services/confluence.js';
import * as jsm from '../services/jsm.js';
import { runAnalysis, simulate } from '../services/analysis.js';
import { createApprovals, evaluateGate } from '../services/approvalsService.js';
import { postRedlines } from '../services/redlineService.js';
import { publishReport } from '../services/reportService.js';
import { seedSample, resetSample, getSampleStatus } from '../services/seeder.js';
import { getCapabilities, diagnostics } from '../services/capabilities.js';
import { redactAnalysisForViewer } from '../services/visibility.js';
import { getBomStatus, importBom, clearBom } from '../services/bomService.js';
import { reconcileHolds, syncEcoStatus, deactivateDeletedEco } from '../services/holds.js';
import { isEco, loadIssue, getProfile, saveProfile, sanitizeProfile, PROFILE_PROPERTY } from '../services/ecoProfile.js';
import {
  getConfig,
  saveConfig,
  getStoredConfig,
  getAnalysis,
  listAnalyses,
  listHolds,
  getGateState,
  setGateState,
  appendLedgerSafe,
  getLedgerWithVerification,
  updateEcoIndex,
  kvSet
} from '../services/storage.js';
import { normalizeIssueKey, unique, statusCategoryOf } from '../services/util.js';

/** Forge cuts UI resolvers off after 25 s; these leave room for the gate check that follows. */
const ANALYSIS_BUDGET_MS = 17000;
const SIMULATE_BUDGET_MS = 18000;
const DASHBOARD_BUDGET_MS = 18000;
const DASHBOARD_LIVE_GATES = 8;

const resolver = new Resolver();

/** Wrap a resolver body in the { ok, data } envelope. */
function define(name, fn) {
  resolver.define(name, async (req) => {
    const started = Date.now();
    try {
      const data = await fn(req.payload || {}, req.context || {});
      log('resolver.ok', { name, ms: Date.now() - started });
      return { ok: true, data: data === undefined ? null : data };
    } catch (err) {
      const error = toErrorInfo(err);
      logError('resolver.error', err, { name, code: error.code, ms: Date.now() - started });
      return { ok: false, error };
    }
  });
}

function issueKeyFromContext(context) {
  const key = normalizeIssueKey(context?.extension?.issue?.key);
  if (!key) throw new AppError(ErrorCodes.VALIDATION, 'This action must be run from a Jira work item.');
  return key;
}

function rememberCloud(context) {
  if (context?.cloudId) kvSet('cloudId', context.cloudId).catch(() => {});
}

async function ledgerSummary(ecoKey) {
  const { events, verification } = await getLedgerWithVerification(ecoKey);
  const last = events[events.length - 1] || null;
  return {
    count: events.length,
    valid: !!verification?.valid,
    headHash: verification?.headHash || last?.hash || null,
    brokenAt: verification?.brokenAt ?? null,
    anchor: verification?.anchor || null,
    reason: verification?.reason || null,
    lastEvent: last ? { type: last.type, ts: last.ts, summary: last.summary } : null
  };
}

const NOT_ECO_GATE = { state: 'not-eco', reasons: [], warnings: [], pending: [], approvals: [], revision: null, changes: [], checks: [] };

const publicGate = (g) =>
  g
    ? {
        state: g.state,
        reasons: g.reasons || [],
        warnings: g.warnings || [],
        pending: g.pending || [],
        approvals: g.approvals || [],
        revision: g.revision || null,
        changes: g.changes || [],
        checks: g.checks || []
      }
    : null;

const unavailableGate = (message) => ({ ...NOT_ECO_GATE, state: 'blocked', reasons: [`The release gate could not be evaluated: ${message}`] });

/* ================================================================ panel */

define('panel.getState', async (_p, context) => {
  rememberCloud(context);
  const issueKey = issueKeyFromContext(context);
  const dl = deadline(20000);
  const config = await getConfig();
  const issue = await loadIssue('user', issueKey);
  const [{ profile, stored }, storedAnalysis, capabilities] = await Promise.all([
    getProfile('user', issue, config),
    getAnalysis(issueKey),
    getCapabilities().catch(() => ({ confluence: false, jsm: false, llm: false, teamworkGraph: false }))
  ]);
  // The stored analysis was gathered with someone's permissions: show this viewer only what they can see.
  const { analysis } = await redactAnalysisForViewer(storedAnalysis, { as: 'user' });
  const eco = isEco(issue, config) || stored || !!storedAnalysis;
  // Jira's issue events are not guaranteed to arrive; when the panel sees a tracked ECO in a Done status, record the release itself (idempotent).
  const issueStatus = issue?.fields?.status;
  if (storedAnalysis && issueStatus?.statusCategory?.key) {
    await syncEcoStatus(issueKey, { statusName: issueStatus.name || null, statusCategory: statusCategoryOf(issueStatus), actorAccountId: context.accountId || null, source: 'panel' }).catch((err) => logError('panel.syncStatus', err, { issueKey }));
  }
  let gate = NOT_ECO_GATE;
  let ledger = { count: 0, valid: true, headHash: null, brokenAt: null, anchor: null, reason: null, lastEvent: null };
  if (eco) {
    [gate, ledger] = await Promise.all([
      withTimeout(
        evaluateGate(issueKey, { as: 'user', config, analysis, issue, storedProfile: stored, actorAccountId: context.accountId, timeoutMs: dl.budget(6000) }),
        dl.budget(10000),
        'release gate'
      ).catch((err) => {
        logError('panel.gate', err, { issueKey });
        return unavailableGate(err.message);
      }),
      ledgerSummary(issueKey).catch((err) => {
        // The ledger is secondary information: a KVS hiccup must not blank the whole panel.
        logError('panel.ledger', err, { issueKey });
        return { count: 0, valid: false, headHash: null, brokenAt: null, anchor: null, reason: 'The ledger could not be read.', lastEvent: null };
      })
    ]);
  }
  const authors = [issue.fields?.reporter?.accountId, issue.fields?.creator?.accountId].filter(Boolean);
  return {
    issueKey,
    issueSummary: issue?.fields?.summary || '',
    issueStatus: issue?.fields?.status?.name || null,
    isEco: eco,
    profile,
    profileStored: stored,
    analysis,
    gate: publicGate(gate),
    approvals: gate.approvals || [],
    ledgerSummary: ledger,
    viewer: { accountId: context.accountId || null, isAuthor: authors.includes(context.accountId) },
    config: {
      frameworks: config.frameworks,
      departments: config.departments,
      gatedStatuses: config.gatedStatuses,
      gateDoneCategory: config.gateDoneCategory,
      approvalPolicy: config.approvalPolicy,
      aiNarratives: !!config.ai?.narratives
    },
    capabilities
  };
});

define('panel.saveProfile', async (payload, context) => {
  const issueKey = issueKeyFromContext(context);
  const [before, config] = await Promise.all([getAnalysis(issueKey), getConfig()]);
  const profile = await saveProfile('user', issueKey, payload.profile);
  let analysisStale = !!before;
  try {
    const issue = await loadIssue('user', issueKey);
    const { profile: effective } = await getProfile('user', issue, config);
    analysisStale = !!before && before.revision?.id !== changeRevision(effective, before.revision).id;
  } catch (err) {
    logError('panel.saveProfile.revision', err, { issueKey });
  }
  if (analysisStale || !before) {
    // Whoever decides what the ECO changes can't also approve it.
    await updateEcoIndex(issueKey, (prev) => ({ profileEditors: [...new Set([...(prev.profileEditors || []), context.accountId].filter(Boolean))].slice(-50) })).catch((err) =>
      logError('panel.saveProfile.editors', err, { issueKey })
    );
  }
  if (analysisStale) {
    // A cached "ready" must not survive a material change (the validator's failure policy reads it).
    const state = await getGateState(issueKey);
    if (state) await setGateState(issueKey, { ...state, state: 'unknown', reasons: ['The ECO profile changed after the last gate check.'] });
  }
  await appendLedgerSafe(issueKey, {
    type: 'PROFILE_UPDATED',
    actorAccountId: context.accountId,
    summary: `ECO profile updated: ${profile.currentPart || '?'}${profile.proposedPart ? ` → ${profile.proposedPart}` : ''} (${profile.changeType})${analysisStale ? '; the analysis and sign-offs are now out of date' : ''}`,
    data: {
      currentPart: profile.currentPart,
      proposedPart: profile.proposedPart,
      changeType: profile.changeType,
      fff: profile.fff,
      interchangeable: profile.interchangeable,
      safetyCritical: profile.safetyCritical,
      regulated: profile.regulated,
      frameworks: profile.regulatoryFrameworks,
      analysisStale
    }
  });
  return { profile, analysisStale };
});

define('panel.runAnalysis', async (_p, context) => {
  rememberCloud(context);
  const issueKey = issueKeyFromContext(context);
  const dl = deadline(23000);
  const analysis = await runAnalysis({ issueKey, accountId: context.accountId, mode: 'user', cloudId: context.cloudId, force: true, budgetMs: ANALYSIS_BUDGET_MS });
  const gate = await withTimeout(
    evaluateGate(issueKey, { as: 'user', analysis, actorAccountId: context.accountId, timeoutMs: dl.budget(4000) }),
    dl.budget(5000),
    'release gate'
  ).catch((err) => {
    logError('panel.runAnalysis.gate', err);
    return null;
  });
  return { analysis, gate: publicGate(gate) };
});

define('panel.createApprovals', async (_p, context) => {
  const issueKey = issueKeyFromContext(context);
  const res = await createApprovals({ issueKey, accountId: context.accountId, as: 'user' });
  return { created: res.created, existing: res.existing, superseded: res.superseded, gate: publicGate(res.gate), warnings: res.warnings };
});

define('panel.postRedlines', async (payload, context) => {
  const issueKey = issueKeyFromContext(context);
  const pageIds = Array.isArray(payload.pageIds) ? payload.pageIds.map(String).filter((x) => /^\d+$/.test(x)).slice(0, 50) : undefined;
  return postRedlines({ issueKey, accountId: context.accountId, as: 'user', pageIds });
});

define('panel.publishReport', async (payload, context) => {
  const issueKey = issueKeyFromContext(context);
  const spaceId = payload.spaceId && /^\d+$/.test(String(payload.spaceId)) ? String(payload.spaceId) : null;
  const res = await publishReport({ issueKey, accountId: context.accountId, spaceId, as: 'user' });
  return { pageId: res.pageId, url: res.url, title: res.title };
});

define('panel.getLedger', async (_p, context) => {
  const issueKey = issueKeyFromContext(context);
  await loadIssue('user', issueKey); // permission check
  return getLedgerWithVerification(issueKey);
});

/* ================================================================= page */

/** Gate column of the dashboard: the last recorded evaluation, or a live one for a few ECOs without it. */
async function dashboardGates(entries, config, dl) {
  const out = new Map();
  const states = await mapLimitSettled(entries, 10, async (e) => [e.analysis.ecoKey, await getGateState(e.analysis.ecoKey)]);
  for (const r of states) {
    if (!r.ok) continue;
    const [key, s] = r.value;
    if (s?.state === 'ready' || s?.state === 'blocked') out.set(key, { gate: s.state, pending: s.pendingCount ?? null });
  }
  const unknown = entries.filter((e) => !out.has(e.analysis.ecoKey) && !e.released).slice(0, DASHBOARD_LIVE_GATES);
  await mapLimitSettled(unknown, 4, async (e) => {
    if (dl.remaining() < 3000) return;
    const gate = await withTimeout(evaluateGate(e.analysis.ecoKey, { as: 'user', config, analysis: e.analysis, recordEvents: false }), dl.budget(5000), 'dashboard gate');
    if (gate.state === 'ready' || gate.state === 'blocked') {
      const missing = (e.analysis.departments || []).filter((d) => d.required && !gate.approvals.some((a) => a.current && a.department === d.id)).length;
      out.set(e.analysis.ecoKey, { gate: gate.state, pending: gate.pending.length + missing });
    }
  });
  return out;
}

/** Active holds whose ECO can no longer be found, for administrators. Never throws. */
async function findOrphanHolds(candidates, dl) {
  if (!candidates.length) return [];
  try {
    if (!(await jira.isJiraAdmin())) return [];
    const keys = unique(candidates.map((h) => h.ecoKey)).slice(0, 100);
    const { missing } = await jira.bulkFetchIssues('app', keys, ['status'], { timeoutMs: dl.budget(3000) });
    return missing.map((ecoKey) => ({ ecoKey, parts: unique(candidates.filter((h) => h.ecoKey === ecoKey).map((h) => h.part)) }));
  } catch (err) {
    logError('dashboard.orphans', err);
    return [];
  }
}

define('page.releaseOrphanHold', async (payload, context) => {
  if (!(await jira.isJiraAdmin())) throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators can lift a hold by hand.');
  const ecoKey = normalizeIssueKey(payload.ecoKey);
  if (!ecoKey) throw new AppError(ErrorCodes.VALIDATION, 'A valid ECO key is required.');
  const { missing } = await jira.bulkFetchIssues('app', [ecoKey], ['status']);
  if (!missing.includes(ecoKey)) throw new AppError(ErrorCodes.VALIDATION, `${ecoKey} still exists. Release it through its workflow instead.`);
  const released = await deactivateDeletedEco(ecoKey, context.accountId, { why: 'Hold lifted by an administrator because the ECO can no longer be found' });
  return { ecoKey, released };
});

define('page.getDashboard', async () => {
  const dl = deadline(DASHBOARD_BUDGET_MS);
  const [analyses, holds, config, siteUrl] = await Promise.all([listAnalyses(500), listHolds({ max: 2000 }), getConfig(), jira.getSiteUrl('user')]);
  const keys = unique(analyses.map((a) => normalizeIssueKey(a.ecoKey)).filter(Boolean));

  // Live status + permission filter: only ECOs the current user can see.
  const fetched = await jira.bulkFetchIssues('user', keys, ['summary', 'status'], { timeoutMs: dl.budget(8000) });
  const visible = new Map(fetched.issues.map((i) => [i.key, i]));

  const entries = analyses
    .filter((a) => visible.has(a.ecoKey))
    .map((a) => ({ analysis: a, issue: visible.get(a.ecoKey), released: statusCategoryOf(visible.get(a.ecoKey).fields?.status) === 'done' }));
  entries.sort((x, y) => (y.analysis.risk?.score ?? -1) - (x.analysis.risk?.score ?? -1));
  const gates = await dashboardGates(entries, config, dl);

  const ecos = entries.map(({ analysis: a, issue, released }) => {
    const required = (a.departments || []).filter((d) => d.required).length;
    const g = gates.get(a.ecoKey);
    return {
      key: a.ecoKey,
      url: jira.issueUrl(siteUrl, a.ecoKey),
      summary: issue.fields?.summary || a.ecoSummary || '',
      status: issue.fields?.status?.name || a.ecoStatus || 'Unknown',
      statusCategory: statusCategoryOf(issue.fields?.status),
      riskScore: a.risk?.score ?? null,
      riskBand: a.risk?.band || null,
      pendingApprovals: g ? (g.pending ?? (g.gate === 'ready' ? 0 : required)) : required,
      gate: g?.gate || 'unknown',
      released,
      updatedAt: a.createdAt,
      parts: a.parts?.all || [],
      conflicts: (a.impacts?.conflicts || []).length,
      documents: (a.impacts?.documents || []).length,
      tickets: (a.impacts?.tickets || []).length
    };
  });

  const visibleHolds = (await reconcileHolds(holds.filter((h) => visible.has(h.ecoKey)), { timeoutMs: dl.budget(4000) })).filter((h) => h.inactiveReason !== 'removed');
  // A deleted ECO whose delete event never arrived keeps its hold. Only an administrator may decide to lift it,
  // because "not found" can also mean the app is not allowed to see the issue.
  const orphanHolds = await findOrphanHolds(holds.filter((h) => h.active && !visible.has(h.ecoKey)), dl);

  const active = ecos.filter((e) => !e.released);
  const scored = active.filter((e) => typeof e.riskScore === 'number');
  return {
    ecos,
    holds: visibleHolds,
    orphanHolds,
    stats: {
      activeEcos: active.length,
      blocked: active.filter((e) => e.gate === 'blocked').length,
      avgRisk: scored.length ? Math.round(scored.reduce((s, e) => s + e.riskScore, 0) / scored.length) : 0,
      partsOnHold: unique(visibleHolds.filter((h) => h.active).map((h) => h.part)).length
    }
  };
});

define('page.simulate', async (payload, context) => {
  rememberCloud(context);
  return simulate(payload || {}, context.accountId, { mode: 'user', cloudId: context.cloudId, budgetMs: SIMULATE_BUDGET_MS });
});

define('page.convertToEco', async (payload, context) => {
  const sim = payload.simulation;
  if (!sim || !sim.profile) throw new AppError(ErrorCodes.VALIDATION, 'A simulation result is required.');
  const projectKey = String(payload.projectKey || '').toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+$/.test(projectKey)) throw new AppError(ErrorCodes.VALIDATION, 'Choose a project.');
  if (!/^\d+$/.test(String(payload.issueTypeId || ''))) throw new AppError(ErrorCodes.VALIDATION, 'Choose an issue type.');
  const config = await getConfig();
  const profile = sanitizeProfile(sim.profile, { ecoKey: null, source: 'profile' });
  if (!profile.currentPart) throw new AppError(ErrorCodes.VALIDATION, 'The simulation has no current part.');
  const title = profile.proposedPart ? `Replace ${profile.currentPart} with ${profile.proposedPart}${profile.productLine ? ` on ${profile.productLine}` : ''}` : profile.title || `Change ${profile.currentPart}`;
  const prefix = config.ecoDetection?.summaryPrefixes?.[0] || 'ECO';
  const risk = sim.risk || {};
  const description = adf.doc(
    adf.p(adf.strong('Current part: '), profile.currentPart),
    profile.proposedPart ? adf.p(adf.strong('Proposed part: '), profile.proposedPart) : null,
    profile.productLine ? adf.p(adf.strong('Product line: '), profile.productLine) : null,
    profile.description ? adf.p(profile.description) : null,
    adf.h(3, 'RippleGuard simulation'),
    adf.bullets(
      [
        typeof risk.score === 'number' ? `Risk ${risk.score}/100 (${risk.band})` : null,
        sim.classification?.changeClass ? `Change class ${sim.classification.changeClass}` : null,
        typeof sim.delay?.days === 'number' ? `Estimated delay ${sim.delay.days} day(s)` : null,
        `${(sim.impacts?.documents || []).length} affected document(s), ${(sim.impacts?.tickets || []).length} open ticket(s)`
      ].filter(Boolean)
    ),
    sim.narrative ? adf.p(String(sim.narrative).slice(0, 2000)) : null
  );
  const res = await jira.createIssueResilient('user', {
    project: { key: projectKey },
    issuetype: { id: String(payload.issueTypeId) },
    summary: `${prefix}: ${title}`.slice(0, 250),
    labels: [config.ecoDetection?.labels?.[0] || 'eco'],
    description
  });
  const siteUrl = await jira.getSiteUrl('user');
  try {
    await jira.setIssueProperty('user', res.key, PROFILE_PROPERTY, { ...profile, ecoKey: res.key, source: 'profile' });
  } catch (err) {
    logError('convertToEco.profile', err);
  }
  await appendLedgerSafe(res.key, {
    type: 'SIMULATION_CONVERTED',
    actorAccountId: context.accountId,
    summary: `ECO created from simulation ${sim.id || ''} (risk ${risk.score ?? '?'})`.trim(),
    data: { simulationId: sim.id || null, riskScore: risk.score ?? null, riskBand: risk.band || null, parts: [profile.currentPart, profile.proposedPart].filter(Boolean) }
  });
  return { issueKey: res.key, url: jira.issueUrl(siteUrl, res.key) };
});

define('page.getProjects', async () => {
  const projects = await jira.listProjects('user', 100);
  return projects.map((p) => ({
    id: String(p.id),
    key: p.key,
    name: p.name,
    projectTypeKey: p.projectTypeKey,
    issueTypes: (p.issueTypes || []).map((t) => ({ id: String(t.id), name: t.name, subtask: !!t.subtask }))
  }));
});

define('page.getSpaces', async () => {
  try {
    const spaces = await confluence.listSpaces('user', 100);
    return spaces.filter((s) => s.status !== 'archived').map((s) => ({ id: s.id, key: s.key, name: s.name }));
  } catch (err) {
    if (confluence.isUnavailable(err)) throw new AppError(ErrorCodes.PRODUCT_UNAVAILABLE, 'Confluence is not available on this site.');
    throw err;
  }
});

define('page.getServiceDesks', async () => {
  try {
    return (await jsm.listServiceDesks('user', 50)).map((s) => ({ id: s.id, projectKey: s.projectKey, projectName: s.projectName }));
  } catch (err) {
    if (jsm.isUnavailable(err)) return [];
    throw err;
  }
});

define('page.getConfig', async () => {
  const [config, isAdmin] = await Promise.all([getConfig(), jira.isJiraAdmin()]);
  return { config, isAdmin };
});


/** Reject settings that would silently break extraction or sign-off. `previous` is the stored config, to judge the merged result. */
export function validateConfigInput(input, previous = {}) {
  const invalid = (message) => new AppError(ErrorCodes.VALIDATION, message);
  if (!input || typeof input !== 'object') throw invalid('config is required');
  if (input.partNumberPattern !== undefined) {
    try {
      const src = String(input.partNumberPattern);
      new RegExp(src);
      // The shipped default (and an unchanged stored value) is trusted; only new patterns are screened.
      if (src !== DEFAULT_CONFIG.partNumberPattern && src !== previous.partNumberPattern && riskyRegex(src)) throw new Error('it is too complex or has nested quantifiers that can hang matching');
    } catch (e) {
      throw invalid(`Part number pattern is not a valid regular expression: ${e.message}`);
    }
  }
  if (input.gatedStatuses !== undefined && (!Array.isArray(input.gatedStatuses) || input.gatedStatuses.some((s) => typeof s !== 'string'))) {
    throw invalid('gatedStatuses must be a list of status names.');
  }
  if (input.gatedStatuses !== undefined || input.gateDoneCategory !== undefined) {
    const statuses = input.gatedStatuses !== undefined ? input.gatedStatuses : previous.gatedStatuses;
    const doneCat = input.gateDoneCategory !== undefined ? input.gateDoneCategory : previous.gateDoneCategory;
    if (!(statuses || []).some((x) => String(x).trim()) && !doneCat) {
      throw invalid('At least one gated status, or "gate every Done-category status", must be set; otherwise the production gate would never block anything.');
    }
  }
  if (input.approvalLabel !== undefined && !/^[A-Za-z0-9_-]{2,50}$/.test(String(input.approvalLabel))) {
    throw invalid('approvalLabel must be a single Jira label (letters, digits, - and _).');
  }
  if (input.gateDoneCategory !== undefined && typeof input.gateDoneCategory !== 'boolean') throw invalid('gateDoneCategory must be true or false.');
  if (input.requiredByChangeType !== undefined) {
    const map = input.requiredByChangeType;
    if (!map || typeof map !== 'object' || Object.values(map).some((v) => !Array.isArray(v) || v.some((x) => typeof x !== 'string'))) {
      throw invalid('requiredByChangeType must list department ids per change type.');
    }
  }
  const policy = input.approvalPolicy;
  if (policy === undefined) return;
  if (!policy || typeof policy !== 'object') throw invalid('approvalPolicy must be an object.');
  for (const flag of ['independentApprover', 'assigneeMustSign', 'requireHuman']) {
    if (policy[flag] !== undefined && typeof policy[flag] !== 'boolean') throw invalid(`approvalPolicy.${flag} must be true or false.`);
  }
  if (policy.rejectionPattern !== undefined && policy.rejectionPattern !== '') {
    let re;
    try {
      re = new RegExp(String(policy.rejectionPattern), 'i');
    } catch (e) {
      throw invalid(`The rejection pattern is not a valid regular expression: ${e.message}`);
    }
    if (riskyRegex(String(policy.rejectionPattern))) throw invalid('The rejection pattern is too long or has nested quantifiers that can hang matching.');
    if (!['Rejected', 'Declined'].every((s) => re.test(s))) throw invalid('The rejection pattern must match at least "Rejected" and "Declined", otherwise refusals would count as approvals.');
    if (['Done', 'Approved', 'Closed'].some((s) => re.test(s))) throw invalid('The rejection pattern matches normal completion statuses (Done, Approved, Closed), so no approval could ever pass.');
  }
}

define('page.saveConfig', async (payload, context) => {
  if (!(await jira.isJiraAdmin())) throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators can change RippleGuard settings.');
  const input = payload.config;
  const previous = await getStoredConfig();
  validateConfigInput(input, previous);
  const next = { ...previous, ...input };
  if (input.approvalPolicy) next.approvalPolicy = { ...(previous.approvalPolicy || {}), ...input.approvalPolicy };
  const config = await saveConfig(next);
  log('config.saved', { by: context.accountId });
  return { config };
});

define('page.getBom', async () => getBomStatus());

define('page.importBom', async (payload, context) => {
  if (!(await jira.isJiraAdmin())) throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators can import a bill of materials.');
  const csv = String(payload.csv || '');
  if (csv.length > 600_000) throw new AppError(ErrorCodes.VALIDATION, 'The file is too large (limit about 600 KB).');
  return importBom(csv, context.accountId);
});

define('page.clearBom', async () => {
  if (!(await jira.isJiraAdmin())) throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators can remove the bill of materials.');
  await clearBom();
  return getBomStatus();
});

define('page.searchUsers', async (payload) => {
  const q = String(payload.query || '').trim();
  if (q.length < 2) return [];
  const users = await jira.searchUsers('user', q.slice(0, 100), 20);
  return users.map((u) => ({ accountId: u.accountId, displayName: u.displayName, avatarUrl: u.avatarUrls?.['48x48'] || null }));
});

define('page.seedSample', async (payload, context) => {
  const spaceId = payload.spaceId ? String(payload.spaceId) : null;
  const serviceDeskId = payload.serviceDeskId ? String(payload.serviceDeskId) : null;
  if (spaceId && !/^\d+$/.test(spaceId)) throw new AppError(ErrorCodes.VALIDATION, 'Invalid space id.');
  if (serviceDeskId && !/^\d+$/.test(serviceDeskId)) throw new AppError(ErrorCodes.VALIDATION, 'Invalid service desk id.');
  return seedSample({ projectKey: payload.projectKey, spaceId, serviceDeskId }, context.accountId);
});

define('page.resetSample', async (_p, context) => resetSample(context.accountId));

define('page.getSampleStatus', async (_p, context) => getSampleStatus(context.accountId));

define('page.getLedger', async (payload) => {
  const ecoKey = normalizeIssueKey(payload.ecoKey);
  if (!ecoKey) throw new AppError(ErrorCodes.VALIDATION, 'A valid ECO key is required.');
  await loadIssue('user', ecoKey); // permission check: the user must be able to view the ECO
  return getLedgerWithVerification(ecoKey);
});

define('page.diagnostics', async () => diagnostics());

export const uiResolver = resolver.getDefinitions();
