/**
 * jira:workflowValidator — the RippleGuard production gate. See docs/ARCHITECTURE.md section 6.
 *
 * Failure policy (deliberate, documented):
 * - The validator NEVER throws.
 * - On an unexpected API error or timeout it fails OPEN (result: true) so a RippleGuard outage cannot
 *   freeze every workflow on the site — EXCEPT when the issue is a tracked ECO (stored analysis exists)
 *   whose last known state in KVS still lists pending approvals. In that case it fails CLOSED, quoting
 *   the cached state, because releasing a change with known open approvals is the risk the gate exists for.
 */
import * as jira from '../services/jira.js';
import { isEco, PROFILE_PROPERTY } from '../services/ecoProfile.js';
import { evaluateGate } from '../services/approvalsService.js';
import { getConfig, getAnalysis, getHoldsForPart, getLedgerHead, appendLedgerSafe } from '../services/storage.js';
import { withTimeout, log, logError } from '../services/http.js';
import { normalizeIssueKey, truncate } from '../services/util.js';

const BUDGET_MS = 7000;
const DEDUPE_MS = 60_000;
const MAX_MESSAGE = 1000;

async function targetStatusName(statusId) {
  if (!statusId) return null;
  try {
    const s = await jira.getStatus('app', String(statusId));
    return s?.name || null;
  } catch (err) {
    logError('gate.status', err, { statusId });
    return null;
  }
}

/** Write GATE_* events, skipping an identical event type written in the last 60s. */
async function recordGate(ecoKey, type, actorAccountId, summary, data) {
  try {
    const head = await getLedgerHead(ecoKey);
    if (head && head.type === type && Date.now() - Date.parse(head.ts) < DEDUPE_MS) return;
    await appendLedgerSafe(ecoKey, { type, actorAccountId, summary, data });
  } catch (err) {
    logError('gate.ledger', err, { ecoKey });
  }
}

function blockMessage(ecoKey, gate) {
  const lines = [`RippleGuard: ${ecoKey} cannot be released yet.`, ...gate.reasons];
  if (gate.warnings?.length) lines.push(...gate.warnings.map((w) => `Warning: ${w}`));
  return truncate(lines.join(' '), MAX_MESSAGE);
}

/** Cached pending approvals from KVS (holds), used for fail-closed decisions. */
async function cachedPending(analysis) {
  if (!analysis?.parts?.current) return [];
  try {
    const holds = await getHoldsForPart(analysis.parts.current);
    const mine = holds.find((h) => h.ecoKey === analysis.ecoKey);
    return mine?.pendingApprovals || [];
  } catch {
    return [];
  }
}

async function evaluate(args) {
  const issueKey = normalizeIssueKey(args?.issue?.key);
  if (!issueKey) return { result: true };
  const config = await getConfig();
  const statusName = await targetStatusName(args?.transition?.to?.id);
  const gated = (config.gatedStatuses || []).map((s) => s.toLowerCase());
  if (!statusName || !gated.includes(statusName.toLowerCase())) return { result: true };

  const [issue, analysis, profile] = await Promise.all([
    jira.getIssue('app', issueKey, ['summary', 'labels', 'issuetype', 'status']),
    getAnalysis(issueKey),
    jira.getIssueProperty('app', issueKey, PROFILE_PROPERTY).catch(() => null)
  ]);
  if (!isEco(issue, config) && !analysis && !profile) return { result: true };

  const ctx = { issueKey, analysis, statusName };
  const gate = await evaluateGate(issueKey, { as: 'app', config, analysis, issue, storedProfile: !!profile, actorAccountId: args?.user?.accountId || null });
  const actor = args?.user?.accountId || null;
  if (gate.state === 'blocked') {
    await recordGate(issueKey, 'GATE_BLOCKED', actor, `Release to "${statusName}" blocked: ${truncate(gate.reasons.join(' '), 400)}`, {
      targetStatus: statusName,
      reasons: gate.reasons,
      pending: gate.pending.map((a) => ({ key: a.key, department: a.department }))
    });
    return { result: false, errorMessage: blockMessage(issueKey, gate), ctx };
  }
  await recordGate(issueKey, 'GATE_PASSED', actor, `Release to "${statusName}" allowed: all approvals done`, {
    targetStatus: statusName,
    approvals: (gate.approvals || []).map((a) => a.key),
    warnings: gate.warnings
  });
  return { result: true, ctx };
}

export async function productionGate(args) {
  const started = Date.now();
  const issueKey = normalizeIssueKey(args?.issue?.key);
  try {
    const out = await withTimeout(evaluate(args), BUDGET_MS, 'production gate');
    log('gate.evaluated', { issueKey, result: out.result, ms: Date.now() - started });
    return out.errorMessage ? { result: out.result, errorMessage: out.errorMessage } : { result: out.result };
  } catch (err) {
    logError('gate.error', err, { issueKey, ms: Date.now() - started });
    // Fail closed only for a tracked ECO with known pending approvals (from KVS); otherwise fail open.
    try {
      const analysis = issueKey ? await withTimeout(getAnalysis(issueKey), 1500, 'gate fallback') : null;
      const pending = await withTimeout(cachedPending(analysis), 1500, 'gate fallback holds');
      if (analysis && pending.length) {
        return {
          result: false,
          errorMessage: truncate(`RippleGuard: ${issueKey} cannot be released. Last known pending approvals: ${pending.join(', ')}. (Live check unavailable: ${err.message})`, MAX_MESSAGE)
        };
      }
    } catch (fallbackErr) {
      logError('gate.fallback', fallbackErr, { issueKey });
    }
    return { result: true };
  }
}
