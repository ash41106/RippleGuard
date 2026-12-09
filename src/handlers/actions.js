/**
 * Rovo actions / MCP tools. Each handler returns compact JSON with a `summary` string an LLM can relay.
 * Interactive callers run asUser. Read-only tools (GET) fall back to asApp only when the user context
 * is unavailable (external MCP clients), and then return only non-sensitive data.
 */
import { AppError, ErrorCodes, ProductError, toErrorInfo, log, logError } from '../services/http.js';
import { runAnalysis, simulate } from '../services/analysis.js';
import { createApprovals, evaluateGate } from '../services/approvalsService.js';
import { postRedlines } from '../services/redlineService.js';
import { publishReport } from '../services/reportService.js';
import { redactAnalysisForViewer, visibleIssueKeys } from '../services/visibility.js';
import { reconcileHolds } from '../services/holds.js';
import { getAnalysis, getHoldsForPart, listHolds, kvSet } from '../services/storage.js';
import { normalizeIssueKey, cleanPart, unique, truncate } from '../services/util.js';

/* ------------------------------------------------------------- helpers */

function resolveIssueKey(payload) {
  const input = normalizeIssueKey(payload?.issueKey);
  if (input) return input;
  const ctxKey = normalizeIssueKey(payload?.context?.jira?.issueKey);
  if (ctxKey) return ctxKey;
  throw new AppError(ErrorCodes.VALIDATION, 'Tell me which ECO work item to use (for example ENG-42), or open the ECO in Jira.');
}

function cloudIdOf(payload) {
  const c = payload?.context?.cloudId;
  if (c) kvSet('cloudId', c).catch(() => {});
  return c || null;
}

/** True when asUser failed because there is no usable user context (external MCP clients). */
function isUserContextFailure(err) {
  if (err instanceof ProductError) return err.status === 401;
  // @forge/api throws NeedsAuthenticationError('Authentication Required') when asUser() has no user.
  if (err?.name === 'NEEDS_AUTHENTICATION_ERR') return true;
  return /asUser|user context|no user|authori[sz]|authenticat/i.test(String(err?.message || ''));
}

/** Invoking user of a Rovo action / MCP tool (shape differs between invocation surfaces). */
function actorOf(context, payload) {
  return context?.accountId || context?.principal?.accountId || payload?.context?.accountId || null;
}

/** Run an action body and convert failures into a relayable error object. */
async function run(name, fn) {
  const started = Date.now();
  try {
    const out = await fn();
    log('action.ok', { name, ms: Date.now() - started });
    return out;
  } catch (err) {
    const info = toErrorInfo(err);
    logError('action.error', err, { name, code: info.code });
    return { error: info.code, summary: `RippleGuard could not complete "${name}": ${info.message}` };
  }
}

const compactDoc = (d) => ({ title: d.title, kind: d.docKind, url: d.url, depth: d.depth, matches: (d.matches || []).slice(0, 1).map((m) => truncate(m.snippet || m.part, 140)), safety: (d.safetySignals || []).slice(0, 4) });
const compactTicket = (t) => ({ key: t.key, summary: truncate(t.summary, 120), kind: t.kind, status: t.status, assignee: t.assigneeName || null, due: t.dueDate || null, url: t.url });

function compactAnalysis(a) {
  const required = (a.departments || []).filter((d) => d.required);
  return {
    ecoKey: a.ecoKey,
    mode: a.mode,
    parts: a.parts,
    changeClass: a.classification?.changeClass,
    requalification: a.classification?.requalification || [],
    classificationRationale: (a.classification?.rationale || []).slice(0, 5),
    risk: { score: a.risk?.score, band: a.risk?.band, topFactors: (a.risk?.factors || []).slice().sort((x, y) => y.points - x.points).slice(0, 5).map((f) => ({ label: f.label, points: f.points, detail: truncate(f.detail, 160) })) },
    delay: { days: a.delay?.days, criticalPath: (a.delay?.criticalPath || []).map((s) => `${s.step} (${s.days}d)`) },
    conflicts: (a.impacts?.conflicts || []).map((c) => ({ key: c.key, summary: truncate(c.summary, 120), status: c.status, sharedParts: c.sharedParts, url: c.url })),
    documents: (a.impacts?.documents || []).slice(0, 12).map(compactDoc),
    documentCount: (a.impacts?.documents || []).length,
    usedIn: (a.impacts?.assemblies || []).slice(0, 12).map((u) => ({ assembly: u.part, contains: u.childPart, level: u.level })),
    tickets: (a.impacts?.tickets || []).slice(0, 10).map(compactTicket),
    ticketCount: (a.impacts?.tickets || []).length,
    departments: required.map((d) => ({ department: d.label, reason: truncate(d.reason, 160), approver: d.approver?.displayName || null, leadDays: d.leadDays })),
    disposition: {
      effectivity: a.disposition?.effectivity?.advice || a.disposition?.effectivity?.type,
      items: (a.disposition?.items || []).map((i) => `${i.location}: ${i.qty} → ${i.recommendation}`)
    },
    compliance: (a.compliance || []).slice(0, 8).map((c) => `${c.framework} ${c.clause} ${c.title} [${c.status}]`),
    narrative: a.narrative,
    warnings: (a.warnings || []).slice(0, 6),
    url: a.ecoUrl || null
  };
}

function analysisSummary(a, label) {
  const imp = a.impacts || {};
  const conflicts = imp.conflicts || [];
  const parts = a.parts?.current ? `${a.parts.current}${a.parts.proposed ? ` → ${a.parts.proposed}` : ''}` : 'unknown part';
  const bits = [];
  if (conflicts.length) bits.push(`WARNING: ${conflicts.length} conflicting ECO(s) on the same part: ${conflicts.map((c) => c.key).join(', ')}.`);
  bits.push(`${label} ${parts}: risk ${a.risk?.score}/100 (${a.risk?.band}), Class ${a.classification?.changeClass}, estimated delay ${a.delay?.days} day(s).`);
  bits.push(`${(imp.documents || []).length} affected document(s), ${(imp.tickets || []).length} open ticket(s) (${(imp.tickets || []).filter((t) => t.kind === 'supplier-order').length} supplier order(s)).`);
  const req = (a.departments || []).filter((d) => d.required).map((d) => d.label);
  if (req.length) bits.push(`Required approvals: ${req.join(', ')}.`);
  return bits.join(' ');
}

/**
 * A hold as shown to a caller. When the caller can't see the controlling ECO (or there is no user context,
 * as with external MCP clients) only what a buyer needs to act is returned.
 */
function holdView(h, restricted = false) {
  return {
    part: h.part,
    ecoKey: h.ecoKey,
    ecoSummary: restricted ? null : h.ecoSummary,
    ecoUrl: restricted ? null : h.ecoUrl,
    status: h.status,
    riskScore: h.riskScore,
    riskBand: h.riskBand,
    proposedPart: restricted ? null : h.proposedPart,
    pendingApprovals: restricted ? [] : h.pendingApprovals || [],
    updatedAt: h.updatedAt,
    verified: h.verified !== false,
    restricted
  };
}

const visibleKeys = (keys) => visibleIssueKeys('user', unique(keys.map(normalizeIssueKey).filter(Boolean)));

/* ------------------------------------------------------------- actions */

export async function checkChangeImpact(payload, context) {
  return run('check-change-impact', async () => {
    const part = cleanPart(String(payload?.partNumber || ''));
    if (!part) throw new AppError(ErrorCodes.VALIDATION, 'A valid part number is required (for example BC-X200).');
    const own = await getHoldsForPart(part);
    // Also report when the part is the *proposed* replacement on an active ECO.
    const all = await listHolds({ max: 2000 });
    const proposed = all.filter((h) => cleanPart(h.proposedPart || '') === part);
    // Check the controlling ECOs' live status, so a missed event can't leave a stale (or missing) hold.
    const live = await reconcileHolds([...own, ...proposed]);
    const direct = live.slice(0, own.length).filter((h) => h.active);
    // The part may be an assembly that contains a held component.
    const containing = (await reconcileHolds(all.filter((h) => (h.assemblies || []).some((a) => a.part === part)))).filter((h) => h.active);
    const asProposed = live.slice(own.length).filter((h) => h.active);
    const visible = await visibleKeys([...direct, ...asProposed, ...containing].map((h) => h.ecoKey));
    const view = (h) => holdView(h, !visible.has(h.ecoKey));
    const holds = direct.map(view);
    const incoming = asProposed.map(view);
    let recommendation;
    let summary;
    if (holds.length) {
      const keys = unique(holds.map((h) => h.ecoKey));
      recommendation = `DO NOT RELEASE/PURCHASE until ECO ${keys.join(', ')} is released`;
      const h0 = holds[0];
      summary = `${part} is ON HOLD by ${keys.length} active ECO(s): ${holds
        .map((h) => `${h.ecoKey} (${h.status}, risk ${h.riskScore ?? '?'} ${h.riskBand || ''}${h.proposedPart ? `, replacement ${h.proposedPart}` : ''}${h.pendingApprovals.length ? `, pending: ${h.pendingApprovals.join(', ')}` : ''})`)
        .join('; ')}. ${recommendation}.${h0.restricted ? ' Some ECO details are restricted for you.' : ''}`;
    } else {
      recommendation = incoming.length ? `No hold on ${part} itself; it is a proposed replacement part` : 'No active ECO holds';
      summary = `${part} has no active RippleGuard ECO hold.`;
    }
    if (incoming.length) summary += ` ${part} is the proposed replacement part on ${unique(incoming.map((h) => h.ecoKey)).join(', ')} (not yet released).`;
    // A relation read from a Confluence page is only repeated to callers who can see the ECO; imported BOMs are site-wide.
    const containsHeld = containing
      .filter((h) => visible.has(h.ecoKey) || h.assemblies.some((a) => a.part === part && a.source === 'import'))
      .map((h) => ({ component: h.part, ecoKey: h.ecoKey }));
    if (containsHeld.length) {
      const names = unique(containsHeld.map((c) => `${c.component} (${c.ecoKey})`)).join(', ');
      summary += ` WARNING: ${part} contains component(s) on ECO hold: ${names}. Check before building.`;
      if (!holds.length) recommendation = 'Check before building: this assembly contains a held component';
    }
    return { partNumber: part, onHold: holds.length > 0, holds, proposedOn: incoming, containsHeld, recommendation, summary };
  });
}

export async function listActiveEcoHolds(payload, context) {
  return run('list-active-eco-holds', async () => {
    const limit = Math.max(1, Math.min(100, Number(payload?.limit) || 25));
    const holds = (await reconcileHolds(await listHolds({ max: 2000 }))).filter((h) => h.active).sort((a, b) => (b.riskScore ?? 0) - (a.riskScore ?? 0));
    const visible = await visibleKeys(holds.slice(0, limit).map((h) => h.ecoKey));
    const items = holds.slice(0, limit).map((h) => holdView(h, !visible.has(h.ecoKey)));
    const parts = unique(holds.map((h) => h.part));
    const summary = holds.length
      ? `${parts.length} part(s) on active ECO hold across ${unique(holds.map((h) => h.ecoKey)).length} ECO(s). Highest risk: ${items
          .slice(0, 5)
          .map((h) => `${h.part} by ${h.ecoKey} (${h.riskBand || '?'}${h.pendingApprovals.length ? `, ${h.pendingApprovals.length} approval(s) pending` : ''})`)
          .join('; ')}.`
      : 'There are no active ECO part holds.';
    return { total: holds.length, holds: items, summary };
  });
}

export async function getEcoGateStatus(payload, context) {
  return run('get-eco-gate-status', async () => {
    const issueKey = resolveIssueKey(payload);
    let gate;
    let restricted = false;
    try {
      // Read-only: nothing is recorded, and conflicting ECOs the caller can't see are not named.
      const { analysis } = await redactAnalysisForViewer(await getAnalysis(issueKey), { as: 'user' });
      gate = await evaluateGate(issueKey, { as: 'user', analysis, recordEvents: false });
    } catch (err) {
      if (!isUserContextFailure(err)) throw err;
      // External MCP client without user context: read-only app fallback, non-sensitive fields only.
      log('action.gate.appFallback', { issueKey });
      gate = await evaluateGate(issueKey, { as: 'app', recordEvents: false });
      restricted = true;
    }
    if (gate.state === 'not-eco') return { issueKey, state: 'not-eco', summary: `${issueKey} is not an ECO tracked by RippleGuard.` };
    if (restricted) {
      const reasons = (gate.checks || []).filter((c) => !c.ok && c.blocking !== false).map((c) => `Not satisfied: ${c.label}.`);
      const pending = gate.pending.map((a) => ({ department: a.departmentLabel, state: a.state }));
      const summary =
        gate.state === 'ready'
          ? `${issueKey} is READY for production release.`
          : `${issueKey} is BLOCKED from release. ${reasons.join(' ')}${pending.length ? ` Outstanding: ${pending.map((p) => p.department).join(', ')}.` : ''}`;
      return { issueKey, state: gate.state, reasons, pending, warnings: [], restricted, summary };
    }
    const pending = gate.pending.map((a) => ({
      key: a.key,
      department: a.departmentLabel,
      assignee: a.assignee?.displayName || null,
      status: a.status,
      state: a.state,
      why: a.stateReason || null,
      url: a.url
    }));
    const summary =
      gate.state === 'ready'
        ? `${issueKey} is READY for production release: every required approval of the current revision is signed.${gate.warnings.length ? ` Note: ${gate.warnings.join(' ')}` : ''}`
        : `${issueKey} is BLOCKED from release. ${gate.reasons.join(' ')}${gate.warnings.length ? ` Warnings: ${gate.warnings.join(' ')}` : ''}`;
    return { issueKey, state: gate.state, reasons: gate.reasons, changes: gate.changes, pending, warnings: gate.warnings, restricted, summary };
  });
}

export async function simulatePartChange(payload, context) {
  return run('simulate-part-change', async () => {
    const input = {
      currentPart: payload?.currentPart,
      proposedPart: payload?.proposedPart || null,
      description: payload?.description || ''
    };
    const cloudId = cloudIdOf(payload);
    let sim;
    let restricted = false;
    try {
      sim = await simulate(input, actorOf(context, payload), { mode: 'user', cloudId });
    } catch (err) {
      if (!isUserContextFailure(err)) throw err;
      // asApp read-only fallback filtered by the caller's permissions (empty when no account is known).
      sim = await simulate(input, actorOf(context, payload), { mode: 'app', cloudId });
      restricted = !actorOf(context, payload);
    }
    const out = compactAnalysis(sim);
    if (restricted) {
      out.documents = [];
      out.tickets = [];
      out.conflicts = [];
      out.usedIn = [];
    }
    return { ...out, restricted, summary: `${analysisSummary(sim, 'Simulation of')} Nothing was written. ${sim.narrative ? truncate(sim.narrative, 400) : ''}`.trim() };
  });
}

export async function analyzeEcoImpact(payload, context) {
  return run('analyze-eco-impact', async () => {
    const issueKey = resolveIssueKey(payload);
    const analysis = await runAnalysis({ issueKey, accountId: actorOf(context, payload), mode: 'user', cloudId: cloudIdOf(payload) });
    return { ...compactAnalysis(analysis), summary: `${analysisSummary(analysis, `Analysis of ${issueKey}`)} The analysis was saved and the part hold updated.` };
  });
}

export async function createEcoApprovals(payload, context) {
  return run('create-eco-approvals', async () => {
    const issueKey = resolveIssueKey(payload);
    const res = await createApprovals({ issueKey, accountId: actorOf(context, payload), as: 'user' });
    const fmt = (a) => ({ key: a.key, department: a.departmentLabel, assignee: a.assignee?.displayName || null, status: a.status, state: a.state, url: a.url });
    const summary = `${res.created.length} approval(s) created${res.created.length ? `: ${res.created.map((a) => `${a.departmentLabel} ${a.key}${a.assignee?.displayName ? ` → ${a.assignee.displayName}` : ''}`).join(', ')}` : ''}; ${res.existing.length} already existed${res.superseded.length ? `; ${res.superseded.length} approval(s) of an earlier revision superseded` : ''}. Gate: ${res.gate.state.toUpperCase()}.${res.warnings.length ? ` Warnings: ${res.warnings.join(' ')}` : ''}`;
    return { issueKey, created: res.created.map(fmt), existing: res.existing.map(fmt), superseded: res.superseded.map(fmt), gate: { state: res.gate.state, reasons: res.gate.reasons }, warnings: res.warnings, summary };
  });
}

export async function postSopRedlines(payload, context) {
  return run('post-sop-redlines', async () => {
    const issueKey = resolveIssueKey(payload);
    const res = await postRedlines({ issueKey, accountId: actorOf(context, payload), as: 'user' });
    const summary = `Posted redline comments on ${res.posted.length} document(s)${res.posted.length ? `: ${res.posted.map((p) => `${p.title} (${p.changes} change(s))`).join(', ')}` : ''}. Skipped ${res.skipped.length}${res.skipped.length ? `: ${res.skipped.map((s) => `${s.title} - ${s.reason}`).join('; ')}` : ''}.`;
    return { issueKey, posted: res.posted, skipped: res.skipped, summary };
  });
}

export async function publishAuditReport(payload, context) {
  return run('publish-audit-report', async () => {
    const issueKey = resolveIssueKey(payload);
    const res = await publishReport({ issueKey, accountId: actorOf(context, payload), as: 'user' });
    return { issueKey, pageId: res.pageId, title: res.title, url: res.url, summary: `Published "${res.title}" to Confluence: ${res.url}. It is linked from ${issueKey}.` };
  });
}
