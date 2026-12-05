/**
 * Custom UI resolvers (issue panel + global page). Contract: docs/ARCHITECTURE.md section 5.
 * Every resolver returns { ok: true, data } or { ok: false, error: { code, message } }.
 */
import ResolverModule from '@forge/resolver';

// Works with both the Forge bundler (default = class) and plain Node ESM/CJS interop (default = module.exports).
const Resolver = ResolverModule.default || ResolverModule;
import { adf } from '../domain/index.js';
import { AppError, ErrorCodes, toErrorInfo, log, logError } from '../services/http.js';
import * as jira from '../services/jira.js';
import * as confluence from '../services/confluence.js';
import * as jsm from '../services/jsm.js';
import { runAnalysis, simulate } from '../services/analysis.js';
import { createApprovals, evaluateGate } from '../services/approvalsService.js';
import { postRedlines } from '../services/redlineService.js';
import { publishReport } from '../services/reportService.js';
import { seedSample, resetSample, getSampleStatus } from '../services/seeder.js';
import { getCapabilities, diagnostics } from '../services/capabilities.js';
import { isEco, loadIssue, getProfile, saveProfile, sanitizeProfile, PROFILE_PROPERTY } from '../services/ecoProfile.js';
import {
  getConfig,
  saveConfig,
  getStoredConfig,
  getAnalysis,
  listAnalyses,
  listHolds,
  appendLedgerSafe,
  getLedgerWithVerification,
  kvSet
} from '../services/storage.js';
import { normalizeIssueKey, quote, unique, chunk, statusCategoryOf } from '../services/util.js';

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
    lastEvent: last ? { type: last.type, ts: last.ts, summary: last.summary } : null
  };
}

const publicGate = (g) => (g ? { state: g.state, reasons: g.reasons, pending: g.pending, warnings: g.warnings || [] } : null);

/* ================================================================ panel */

define('panel.getState', async (_p, context) => {
  rememberCloud(context);
  const issueKey = issueKeyFromContext(context);
  const config = await getConfig();
  const issue = await loadIssue('user', issueKey);
  const [{ profile, stored }, analysis, capabilities] = await Promise.all([
    getProfile('user', issue, config),
    getAnalysis(issueKey),
    getCapabilities().catch(() => ({ confluence: false, jsm: false, llm: false, teamworkGraph: false }))
  ]);
  const eco = isEco(issue, config) || stored || !!analysis;
  let gate = { state: 'not-eco', reasons: [], pending: [], warnings: [] };
  let approvals = [];
  let ledger = { count: 0, valid: true, headHash: null, brokenAt: null, lastEvent: null };
  if (eco) {
    const [g, l] = await Promise.all([
      evaluateGate(issueKey, { as: 'user', config, analysis, issue, storedProfile: stored, actorAccountId: context.accountId }).catch((err) => {
        logError('panel.gate', err, { issueKey });
        return { state: 'blocked', reasons: [`Gate could not be evaluated: ${err.message}`], pending: [], warnings: [], approvals: [] };
      }),
      ledgerSummary(issueKey).catch((err) => {
        // The ledger is secondary information: a KVS hiccup must not blank the whole panel.
        logError('panel.ledger', err, { issueKey });
        return { count: 0, valid: false, headHash: null, brokenAt: null, lastEvent: null };
      })
    ]);
    gate = g;
    approvals = g.approvals || [];
    ledger = l;
  }
  return {
    issueKey,
    issueSummary: issue?.fields?.summary || '',
    issueStatus: issue?.fields?.status?.name || null,
    isEco: eco,
    profile,
    profileStored: stored,
    analysis,
    gate: publicGate(gate),
    approvals,
    ledgerSummary: ledger,
    config: { frameworks: config.frameworks, departments: config.departments, gatedStatuses: config.gatedStatuses, aiNarratives: !!config.ai?.narratives },
    capabilities
  };
});

define('panel.saveProfile', async (payload, context) => {
  const issueKey = issueKeyFromContext(context);
  const before = await getAnalysis(issueKey);
  const profile = await saveProfile('user', issueKey, payload.profile);
  await appendLedgerSafe(issueKey, {
    type: 'PROFILE_UPDATED',
    actorAccountId: context.accountId,
    summary: `ECO profile updated: ${profile.currentPart || '?'}${profile.proposedPart ? ` → ${profile.proposedPart}` : ''} (${profile.changeType})`,
    data: {
      currentPart: profile.currentPart,
      proposedPart: profile.proposedPart,
      changeType: profile.changeType,
      fff: profile.fff,
      safetyCritical: profile.safetyCritical,
      regulated: profile.regulated,
      frameworks: profile.regulatoryFrameworks,
      analysisStale: !!before
    }
  });
  return { profile };
});

define('panel.runAnalysis', async (_p, context) => {
  rememberCloud(context);
  const issueKey = issueKeyFromContext(context);
  const analysis = await runAnalysis({ issueKey, accountId: context.accountId, mode: 'user', cloudId: context.cloudId, force: true });
  const gate = await evaluateGate(issueKey, { as: 'user', analysis, actorAccountId: context.accountId }).catch((err) => {
    logError('panel.runAnalysis.gate', err);
    return null;
  });
  return { analysis, gate: publicGate(gate) };
});

define('panel.createApprovals', async (_p, context) => {
  const issueKey = issueKeyFromContext(context);
  const res = await createApprovals({ issueKey, accountId: context.accountId, as: 'user' });
  return { created: res.created, existing: res.existing, gate: publicGate(res.gate), warnings: res.warnings };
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
  return getLedgerWithVerification(issueKey);
});

/* ================================================================= page */

define('page.getDashboard', async () => {
  const [analyses, holds, config, siteUrl] = await Promise.all([listAnalyses(500), listHolds({ max: 2000 }), getConfig(), jira.getSiteUrl('user')]);
  const keys = unique(analyses.map((a) => normalizeIssueKey(a.ecoKey)).filter(Boolean));

  // Live status + permission filter: only ECOs the current user can see (one JQL per 50 keys, max 4 calls).
  const visible = new Map();
  let perKeyBudget = 20;
  for (const part of chunk(keys, 50).slice(0, 4)) {
    try {
      const issues = await jira.searchJql('user', `key in (${part.join(',')})`, { fields: ['summary', 'status'], max: 50 });
      for (const i of issues) visible.set(i.key, i);
    } catch (err) {
      // `key in (...)` fails as a whole when one key was deleted or is invisible: check keys one by one (bounded).
      logError('dashboard.keys', err);
      for (const key of part) {
        if (perKeyBudget-- <= 0) break;
        try {
          const i = await jira.getIssue('user', key, ['summary', 'status']);
          visible.set(i.key, i);
        } catch {
          /* deleted or not visible */
        }
      }
    }
  }

  // One JQL for every RippleGuard approval → pending / total per ECO.
  const perEco = new Map();
  try {
    const approvals = await jira.searchJql('user', `labels = ${quote(config.approvalLabel)} ORDER BY created DESC`, { fields: ['parent', 'status', 'summary', 'labels'], max: 300, pageSize: 100 });
    for (const a of approvals) {
      const parent = a.fields?.parent?.key || (String(a.fields?.summary || '').match(/approval:\s*([A-Z][A-Z0-9_]+-\d+)/) || [])[1];
      if (!parent) continue;
      const e = perEco.get(parent) || { pending: 0, total: 0 };
      e.total++;
      if (statusCategoryOf(a.fields?.status) !== 'done') e.pending++;
      perEco.set(parent, e);
    }
  } catch (err) {
    logError('dashboard.approvals', err);
  }

  const ecos = [];
  for (const a of analyses) {
    const issue = visible.get(a.ecoKey);
    if (!issue) continue;
    const appr = perEco.get(a.ecoKey);
    const required = (a.departments || []).filter((d) => d.required).length;
    const done = statusCategoryOf(issue.fields?.status) === 'done';
    let gate = 'unknown';
    if (appr) gate = appr.pending > 0 ? 'blocked' : appr.total >= required ? 'ready' : 'blocked';
    else gate = required > 0 ? 'blocked' : 'ready';
    ecos.push({
      key: a.ecoKey,
      url: jira.issueUrl(siteUrl, a.ecoKey),
      summary: issue.fields?.summary || a.ecoSummary || '',
      status: issue.fields?.status?.name || a.ecoStatus || 'Unknown',
      statusCategory: statusCategoryOf(issue.fields?.status),
      riskScore: a.risk?.score ?? null,
      riskBand: a.risk?.band || null,
      pendingApprovals: appr ? appr.pending : required,
      gate,
      released: done,
      updatedAt: a.createdAt,
      parts: a.parts?.all || [],
      conflicts: (a.impacts?.conflicts || []).length,
      documents: (a.impacts?.documents || []).length,
      tickets: (a.impacts?.tickets || []).length
    });
  }
  ecos.sort((x, y) => (y.riskScore ?? -1) - (x.riskScore ?? -1));
  const visibleHolds = holds.filter((h) => visible.has(h.ecoKey));
  const active = ecos.filter((e) => !e.released);
  const scored = active.filter((e) => typeof e.riskScore === 'number');
  return {
    ecos,
    holds: visibleHolds,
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
  return simulate(payload || {}, context.accountId, { mode: 'user', cloudId: context.cloudId });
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

define('page.saveConfig', async (payload, context) => {
  if (!(await jira.isJiraAdmin())) throw new AppError(ErrorCodes.FORBIDDEN, 'Only Jira administrators can change RippleGuard settings.');
  const input = payload.config;
  if (!input || typeof input !== 'object') throw new AppError(ErrorCodes.VALIDATION, 'config is required');
  if (input.partNumberPattern !== undefined) {
    try {
      new RegExp(String(input.partNumberPattern));
    } catch (e) {
      throw new AppError(ErrorCodes.VALIDATION, `Part number pattern is not a valid regular expression: ${e.message}`);
    }
  }
  if (input.gatedStatuses !== undefined && (!Array.isArray(input.gatedStatuses) || input.gatedStatuses.some((s) => typeof s !== 'string'))) {
    throw new AppError(ErrorCodes.VALIDATION, 'gatedStatuses must be a list of status names.');
  }
  if (input.approvalLabel !== undefined && !/^[A-Za-z0-9_-]{2,50}$/.test(String(input.approvalLabel))) {
    throw new AppError(ErrorCodes.VALIDATION, 'approvalLabel must be a single Jira label (letters, digits, - and _).');
  }
  const previous = await getStoredConfig();
  const config = await saveConfig({ ...previous, ...input });
  log('config.saved', { by: context.accountId });
  return { config };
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

define('page.resetSample', async () => resetSample());

define('page.getSampleStatus', async () => getSampleStatus());

define('page.getLedger', async (payload) => {
  const ecoKey = normalizeIssueKey(payload.ecoKey);
  if (!ecoKey) throw new AppError(ErrorCodes.VALIDATION, 'A valid ECO key is required.');
  await loadIssue('user', ecoKey); // permission check: the user must be able to view the ECO
  return getLedgerWithVerification(ecoKey);
});

define('page.diagnostics', async () => diagnostics());

export const uiResolver = resolver.getDefinitions();
