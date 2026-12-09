/**
 * Part-hold lifecycle. See docs/ARCHITECTURE.md section 6a.
 *
 * A hold stays active while its ECO is open. It is released when the ECO reaches a Done-category status,
 * reactivated if the ECO is reopened, and released when the ECO is deleted. The trigger keeps holds current;
 * every hold read path reconciles them against the live status as well, so a missed event can't leave a stale
 * hold. Fail safe: when the live status can't be established the hold is kept as it is.
 */
import * as jira from './jira.js';
import { holdParts } from './approvalsService.js';
import { getAnalysis, getEcoIndex, updateEcoIndex, updateHoldsForEco, appendLedgerSafe, acquireLock, releaseLock } from './storage.js';
import { log, logError } from './http.js';
import { unique, statusCategoryOf } from './util.js';

const MAX_RECONCILE = 200;

async function trackedParts(ecoKey) {
  const [index, analysis] = await Promise.all([getEcoIndex(ecoKey), getAnalysis(ecoKey)]);
  if (!index && !analysis) return null;
  return { index, parts: index?.parts?.length ? index.parts : holdParts(analysis) };
}

/**
 * Apply an ECO's current status to its holds. Logs ECO_RELEASED / ECO_REOPENED once per real transition.
 * @returns {Promise<{ released: boolean, reopened: boolean } | null>} null when RippleGuard doesn't track the ECO
 *   or another request is applying the same change right now.
 */
export async function syncEcoStatus(ecoKey, { statusName = null, statusCategory, actorAccountId = null, source = 'trigger' }) {
  if (!statusCategory) return null;
  const lock = `ecostatus:${ecoKey}`;
  const token = await acquireLock(lock, 30_000);
  if (!token) return null;
  try {
    const tracked = await trackedParts(ecoKey);
    if (!tracked) return null;
    const { index, parts } = tracked;
    if (index?.deletedAt) return null;
    const done = statusCategory === 'done';
    const wasActive = index ? index.active !== false : true;
    await updateHoldsForEco(ecoKey, parts, {
      active: !done,
      inactiveReason: done ? 'released' : null,
      ...(statusName ? { status: statusName } : {})
    });
    await updateEcoIndex(ecoKey, () => ({ parts, statusCategory, active: !done }));
    const released = done && wasActive;
    const reopened = !done && !wasActive;
    if (released || reopened) {
      await appendLedgerSafe(ecoKey, {
        type: released ? 'ECO_RELEASED' : 'ECO_REOPENED',
        actorAccountId,
        summary: released
          ? `ECO moved to ${statusName || 'a Done status'}: part hold(s) on ${parts.join(', ') || 'no parts'} released`
          : `ECO reopened (${statusName || 'open'}): part hold(s) on ${parts.join(', ') || 'no parts'} active again`,
        data: { status: statusName, statusCategory, parts, source }
      });
    }
    return { released, reopened };
  } finally {
    await releaseLock(lock, token);
  }
}

/** The ECO was deleted: release its holds for good. */
export async function deactivateDeletedEco(ecoKey, actorAccountId = null, { why = 'ECO deleted' } = {}) {
  const tracked = await trackedParts(ecoKey);
  if (!tracked) return false;
  const { index, parts } = tracked;
  if (index?.deletedAt) return false;
  await updateHoldsForEco(ecoKey, parts, { active: false, inactiveReason: 'deleted', pendingApprovals: [] });
  await updateEcoIndex(ecoKey, () => ({ parts, active: false, deletedAt: new Date().toISOString() }));
  await appendLedgerSafe(ecoKey, {
    type: 'ECO_RELEASED',
    actorAccountId,
    summary: `${why}: part hold(s) on ${parts.join(', ') || 'no parts'} released`,
    data: { reason: 'deleted', parts }
  });
  return true;
}

/**
 * Check holds against the live status of their ECOs (read as the app) and persist any transition.
 * @param {object[]} holds hold records (active and/or released)
 * @returns {Promise<object[]>} the holds with `active`, `inactiveReason`, `status` brought up to date and
 *   `verified: false` on those whose ECO could not be checked (kept as stored)
 */
export async function reconcileHolds(holds, { timeoutMs = 5000 } = {}) {
  const list = (holds || []).filter((h) => h && h.ecoKey);
  // Holds of deleted ECOs stay released; everything else is re-checked.
  const keys = unique(list.filter((h) => h.inactiveReason !== 'deleted' && h.inactiveReason !== 'removed').map((h) => h.ecoKey)).slice(0, MAX_RECONCILE);
  if (!keys.length) return list;
  let live;
  try {
    const fetched = await jira.bulkFetchIssues('app', keys, ['status'], { timeoutMs });
    live = new Map(fetched.issues.map((i) => [i.key, i]));
  } catch (err) {
    logError('holds.reconcile', err, { count: keys.length });
    return list.map((h) => ({ ...h, verified: false }));
  }
  const transitions = new Map();
  const out = list.map((h) => {
    if (h.inactiveReason === 'deleted' || h.inactiveReason === 'removed') return h;
    const status = live.get(h.ecoKey)?.fields?.status;
    if (!status?.statusCategory?.key) return { ...h, verified: false };
    const category = statusCategoryOf(status);
    const next = { ...h, status: status.name || h.status, verified: true };
    if (category === 'done' && h.active) {
      transitions.set(h.ecoKey, { statusName: next.status, statusCategory: category });
      return { ...next, active: false, inactiveReason: 'released' };
    }
    if (category !== 'done' && !h.active && h.inactiveReason === 'released') {
      transitions.set(h.ecoKey, { statusName: next.status, statusCategory: category });
      return { ...next, active: true, inactiveReason: null };
    }
    return next;
  });
  for (const [ecoKey, t] of transitions) {
    try {
      await syncEcoStatus(ecoKey, { ...t, source: 'reconciliation' });
    } catch (err) {
      logError('holds.sync', err, { ecoKey });
    }
  }
  if (transitions.size) log('holds.reconciled', { ecos: transitions.size });
  return out;
}
