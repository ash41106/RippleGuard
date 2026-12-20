/**
 * jira:workflowValidator — the RippleGuard production gate. See docs/ARCHITECTURE.md section 6.
 *
 * A transition is gated when it targets one of `config.gatedStatuses`, or (with `gateDoneCategory`) any status in
 * the Done category other than a rejection / cancellation status, or when the target status can't be read.
 *
 * Failure policy (deliberate, documented):
 * - The validator NEVER throws.
 * - On an unexpected error or timeout it fails OPEN for issues RippleGuard doesn't track, so an outage cannot
 *   freeze every workflow on the site.
 * - For a tracked ECO it fails CLOSED, unless the last stored gate evaluation was `ready` for the same revision.
 */
import * as jira from '../services/jira.js';
import { isEco, PROFILE_PROPERTY } from '../services/ecoProfile.js';
import { evaluateGate, persistGateOutcome } from '../services/approvalsService.js';
import { getConfig, getAnalysis, getEcoIndex, getApprovalIndex, getGateState, claimDecision, appendLedgerSafe, LEDGER_ANCHOR_PROPERTY } from '../services/storage.js';
import { deadline, withTimeout, log, logError } from '../services/http.js';
import { isRejection, mergeConfig } from '../domain/index.js';
import { normalizeIssueKey, truncate } from '../services/util.js';

const BUDGET_MS = 7000;
const RECORD_FLOOR_MS = 1500;
const DEDUPE_MS = 60_000;
/** During an outage a remembered "ready" is only trusted this long. */
const READY_MEMORY_MS = 10 * 60_000;
const MAX_MESSAGE = 1000;

async function targetStatus(statusId) {
  if (!statusId) return null;
  try {
    return await jira.getStatusInfo('app', String(statusId), { timeoutMs: 2500 });
  } catch (err) {
    logError('gate.status', err, { statusId });
    return null;
  }
}

/** Is moving into `status` a release that needs sign-off? */
export function isGatedTarget(status, config) {
  if (!status?.name) return true; // unreadable target: evaluate rather than wave it through
  const name = status.name.toLowerCase();
  if ((config.gatedStatuses || []).some((s) => String(s).toLowerCase() === name)) return true;
  if (!config.gateDoneCategory || status.category !== 'done') return false;
  // Cancelling or rejecting a change is not releasing it.
  // A status that also reads like a release ('Released - Not Approved Variants') is never exempted.
  if (/\b(?:release[ds]?|implement\w*|production|ready)\b/i.test(status.name)) return true;
  return !isRejection(status.name, null, config.approvalPolicy);
}

/** Write GATE_* events, skipping an identical event type written in the last 60s. */
async function recordGate(ecoKey, type, actorAccountId, summary, data) {
  try {
    // Atomic: one event of a type per ECO per minute, even when validators run concurrently.
    if (!(await claimDecision(ecoKey, `gate|${type}|${Math.floor(Date.now() / DEDUPE_MS)}`))) return;
    await appendLedgerSafe(ecoKey, { type, actorAccountId, summary, data });
  } catch (err) {
    logError('gate.ledger', err, { ecoKey });
  }
}

/** The gate runs as the app: don't name another ECO to someone who may not be allowed to see it. */
function publicWarnings(gate) {
  const out = (gate.warnings || []).filter((w) => !w.startsWith('Conflicting ECO'));
  if (gate.conflictCount) out.unshift(`${gate.conflictCount} other open ECO(s) also change these parts; see the RippleGuard panel.`);
  return out;
}

function blockMessage(ecoKey, gate) {
  const lines = [`RippleGuard: ${ecoKey} cannot be released yet.`, ...gate.reasons];
  const warnings = publicWarnings(gate);
  if (warnings.length) lines.push(...warnings.map((w) => `Warning: ${w}`));
  return truncate(lines.join(' '), MAX_MESSAGE);
}

async function evaluate(args, dl) {
  const issueKey = normalizeIssueKey(args?.issue?.key);
  if (!issueKey) return { result: true };
  const config = await getConfig({ retry: true });
  const status = await targetStatus(args?.transition?.to?.id);
  if (!isGatedTarget(status, config)) return { result: true };

  const [issue, analysis, ecoIndex, profile, anchor] = await Promise.all([
    jira.getIssue('app', issueKey, jira.ISSUE_FIELDS),
    getAnalysis(issueKey),
    getEcoIndex(issueKey),
    jira.getIssueProperty('app', issueKey, PROFILE_PROPERTY),
    // Stays on the work item when it moves to another project, where its key (and stored analysis) no longer match.
    jira.getIssueProperty('app', issueKey, LEDGER_ANCHOR_PROPERTY).catch(() => null)
  ]);
  // The approval label is only a hint, so it can't exempt an ECO: only a task RippleGuard created is exempt.
  const isApprovalTask = issue?.id ? !!(await getApprovalIndex(String(issue.id)).catch(() => null)) : false;
  if (isApprovalTask) return { result: true };
  if (!isEco(issue, { ...config, approvalLabel: '' }) && !analysis && !ecoIndex && !profile && !anchor) return { result: true };

  const gate = await evaluateGate(issueKey, {
    as: 'app',
    config,
    analysis,
    issue,
    storedProfile: !!profile || !!anchor,
    recordEvents: false,
    timeoutMs: dl.budget(4000)
  });
  const targetName = status?.name || 'the target status';
  const result = gate.state !== 'blocked';
  return {
    result,
    ...(result ? {} : { errorMessage: blockMessage(issueKey, gate) }),
    record: async () => {
      await persistGateOutcome(issueKey, gate, { analysis, ecoIndex, config });
      const actor = args?.user?.accountId || null;
      if (result) {
        await recordGate(issueKey, 'GATE_PASSED', actor, `Release to "${targetName}" allowed: all required approvals signed`, {
          targetStatus: targetName,
          revision: gate.revision?.id || null,
          approvals: gate.approvals.filter((a) => a.current).map((a) => ({ key: a.key, signedBy: a.signedBy?.accountId || null })),
          warnings: publicWarnings(gate)
        });
      } else {
        await recordGate(issueKey, 'GATE_BLOCKED', actor, `Release to "${targetName}" blocked: ${truncate(gate.reasons.join(' '), 400)}`, {
          targetStatus: targetName,
          revision: gate.revision?.id || null,
          reasons: gate.reasons,
          pending: gate.pending.map((a) => ({ key: a.key, department: a.department, state: a.state }))
        });
      }
    }
  };
}

/** What to answer when the live check failed. */
async function failurePolicy(issueKey, err) {
  if (!issueKey) return { result: true };
  const [analysis, ecoIndex, state] = await Promise.all([getAnalysis(issueKey), getEcoIndex(issueKey), getGateState(issueKey)]);
  if (!analysis && !ecoIndex) return { result: true };
  const revisionId = analysis?.revision?.id || ecoIndex?.revisionId || null;
  const fresh = !!state?.at && Date.now() - Date.parse(state.at) < READY_MEMORY_MS;
  if (state?.state === 'ready' && fresh && revisionId && state.revisionId === revisionId) return { result: true };
  const known = state?.reasons?.length ? ` Last known: ${state.reasons.join(' ')}` : '';
  return {
    result: false,
    errorMessage: truncate(`RippleGuard: ${issueKey} cannot be released. The release gate could not be checked (${err.message}); try again.${known}`, MAX_MESSAGE)
  };
}

/**
 * RippleGuard's own storage can't be read. Jira still knows whether this is an ECO, so ask it: an ECO is blocked,
 * anything else moves freely. When Jira can't answer either, stay open so an outage can't freeze the site.
 */
async function storageDownPolicy(args, issueKey) {
  try {
    const config = mergeConfig({});
    const [status, issue, profile, anchor] = await withTimeout(
      Promise.all([
        targetStatus(args?.transition?.to?.id),
        jira.getIssue('app', issueKey, jira.ISSUE_FIELDS),
        jira.getIssueProperty('app', issueKey, PROFILE_PROPERTY).catch(() => null),
        jira.getIssueProperty('app', issueKey, LEDGER_ANCHOR_PROPERTY).catch(() => null)
      ]),
      3000,
      'gate storage fallback'
    );
    if (!isGatedTarget(status, config)) return { result: true };
    if (!isEco(issue, config) && !profile && !anchor) return { result: true };
    return { result: false, errorMessage: `RippleGuard: ${issueKey} cannot be released right now. Its approvals could not be read; try again in a few minutes.` };
  } catch (err) {
    logError('gate.storageDown', err, { issueKey });
    return { result: true };
  }
}

export async function productionGate(args) {
  const started = Date.now();
  const dl = deadline(BUDGET_MS);
  const issueKey = normalizeIssueKey(args?.issue?.key);
  try {
    const out = await withTimeout(evaluate(args, dl), BUDGET_MS, 'production gate');
    if (out.record) {
      // Audit records never change the decision.
      await withTimeout(out.record(), Math.max(RECORD_FLOOR_MS, dl.remaining()), 'gate records').catch((err) => logError('gate.record', err, { issueKey }));
    }
    log('gate.evaluated', { issueKey, result: out.result, ms: Date.now() - started });
    return out.errorMessage ? { result: out.result, errorMessage: out.errorMessage } : { result: out.result };
  } catch (err) {
    logError('gate.error', err, { issueKey, ms: Date.now() - started });
    try {
      return await withTimeout(failurePolicy(issueKey, err), 2000, 'gate fallback');
    } catch (fallbackErr) {
      logError('gate.fallback', fallbackErr, { issueKey });
      return storageDownPolicy(args, issueKey);
    }
  }
}
