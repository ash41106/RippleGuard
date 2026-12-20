/**
 * Approval sub-tasks (or linked tasks) per required department, bound to an ECO revision, and the release gate.
 * See docs/ARCHITECTURE.md section 6.
 *
 * Trust model
 * - Labels on an approval task are only hints: anyone who can edit an issue can copy them. An approval counts only
 *   when RippleGuard created it. Every task it creates is recorded in KVS (`approvalidx:{issueId}`) with the ECO,
 *   department and revision it was created for. That record, not the labels, is the source of truth.
 * - Task status is re-read directly (bulk fetch), not from the search index, so a just-rejected approval can't
 *   slip through on a stale index.
 * - A sign-off is attributed to whoever made the task's last status change (issue changelog), and must satisfy
 *   the approval policy (human, independent of the ECO author, assignee or configured approver).
 */
import { adf, assessApproval, changeRevision, diffSnapshots, describeChanges } from '../domain/index.js';
import { AppError, ErrorCodes, ProductError, mapLimit, mapLimitSettled, withTimeout, log, logError } from './http.js';
import * as jira from './jira.js';
import { isEco, getProfile } from './ecoProfile.js';
import {
  getConfig,
  getAnalysis,
  updateHoldsForEco,
  appendLedgerSafe,
  claimDecision,
  releaseDecision,
  getApprovalIndex,
  setApprovalIndex,
  getEcoIndex,
  updateEcoIndex,
  setGateState,
  acquireLock,
  releaseLock
} from './storage.js';
import { classifyTickets, TICKET_FIELDS } from './tickets.js';
import { contentEditors } from './editors.js';
import { changedSince } from './documentWatch.js';
import { partClause, quote, statusCategoryOf, unique, truncate } from './util.js';

const DEPT_LABEL_PREFIX = 'rg-dept-';
const REV_LABEL_PREFIX = 'rg-rev-';
export const SUPERSEDED_LABEL = 'rg-superseded';
const APPROVAL_FIELDS = ['summary', 'status', 'labels', 'assignee', 'parent', 'issuetype', 'resolution'];
const MAX_APPROVALS = 60;
/** After this many days the gate asks for a fresh analysis (a warning: it does not block). */
const STALE_ANALYSIS_DAYS = 14;

/** Jira labels cannot contain spaces; department ids are camelCase identifiers. */
export const deptLabel = (deptId) => `${DEPT_LABEL_PREFIX}${String(deptId).replace(/[^A-Za-z0-9_-]/g, '')}`;
export const revLabel = (revisionId) => `${REV_LABEL_PREFIX}${String(revisionId).replace(/[^A-Za-z0-9]/g, '')}`;

const hasGateFields = (issue) => !!issue?.fields && ['description', 'reporter', 'creator', 'labels', 'summary'].every((f) => f in issue.fields);
const approverIdsOf = (config, deptId) => (config.departments?.[deptId]?.approvers || []).map((a) => a?.accountId).filter(Boolean);
const authorIdsOf = (issue) => unique([issue?.fields?.reporter?.accountId, issue?.fields?.creator?.accountId]);
const departmentLabelOf = (config, deptId, fallback) => config.departments?.[deptId]?.label || fallback || deptId || 'Approval';

function toApproval(issue, { config, siteUrl, ecoKey }) {
  const f = issue.fields || {};
  const labels = (f.labels || []).map(String);
  const deptTag = labels.find((l) => l.startsWith(DEPT_LABEL_PREFIX));
  const revTag = labels.find((l) => l.startsWith(REV_LABEL_PREFIX));
  const department = deptTag ? deptTag.slice(DEPT_LABEL_PREFIX.length) : null;
  const fromSummary = (String(f.summary || '').match(/\]\s*(.+?) approval:/) || [])[1] || null;
  const statusCategory = statusCategoryOf(f.status);
  return {
    key: issue.key,
    id: String(issue.id),
    url: jira.issueUrl(siteUrl, issue.key),
    department: department || 'unknown',
    departmentLabel: departmentLabelOf(config, department, fromSummary),
    assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName || null } : null,
    status: f.status?.name || 'Unknown',
    statusId: f.status?.id != null ? String(f.status.id) : null,
    statusCategory,
    resolution: f.resolution?.name || null,
    done: statusCategory === 'done',
    revision: revTag ? revTag.slice(REV_LABEL_PREFIX.length) : null,
    current: false,
    superseded: labels.includes(SUPERSEDED_LABEL),
    state: 'pending',
    stateReason: null,
    signedBy: null,
    signedAt: null,
    genuine: false,
    linked: f.parent?.key ? f.parent.key !== ecoKey : true
  };
}

/** JQL that finds RippleGuard-labelled approvals of an ECO (sub-tasks and linked fallback tasks). */
export function approvalsJql(ecoKey, config) {
  const label = quote(config.approvalLabel || 'rippleguard-approval');
  return `labels = ${label} AND (parent = ${ecoKey} OR issue in linkedIssues(${quote(ecoKey)}))`;
}

async function searchApprovalIds(as, ecoKey, config, timeoutMs) {
  try {
    const issues = await jira.searchJql(as, approvalsJql(ecoKey, config), { fields: ['labels'], max: MAX_APPROVALS, timeoutMs });
    return { ids: issues.map((i) => String(i.id)), error: null };
  } catch (err) {
    // linkedIssues() is refused on some sites for issues without links: retry with sub-tasks only
    if (err instanceof ProductError && err.status === 400) {
      try {
        const issues = await jira.searchJql(as, `labels = ${quote(config.approvalLabel)} AND parent = ${ecoKey}`, { fields: ['labels'], max: MAX_APPROVALS, timeoutMs });
        return { ids: issues.map((i) => String(i.id)), error: null };
      } catch (e) {
        return { ids: [], error: e };
      }
    }
    return { ids: [], error: err };
  }
}

/**
 * Load the approvals of an ECO: every task RippleGuard recorded for it plus anything the search finds,
 * re-read directly, annotated with its creation record.
 * @returns {Promise<{ approvals: object[], index: Map<string, object> }>}
 */
async function loadApprovals(as, ecoKey, config, { ecoIndex, timeoutMs } = {}) {
  const [siteUrl, idx, found] = await Promise.all([
    jira.getSiteUrl(as),
    ecoIndex !== undefined ? Promise.resolve(ecoIndex) : getEcoIndex(ecoKey).catch(() => null),
    searchApprovalIds(as, ecoKey, config, timeoutMs)
  ]);
  const recorded = (idx?.approvalIds || []).map(String);
  if (found.error) {
    logError('approvals.search', found.error, { ecoKey });
    if (!recorded.length) throw found.error;
  }
  // Never cap the recorded ids: the newest approvals are at the end of the list (the index itself keeps 200).
  const ids = unique([...recorded, ...found.ids]);
  const index = new Map();
  if (!ids.length) return { approvals: [], index };
  const [fetched, records] = await Promise.all([
    jira.bulkFetchIssues(as, ids, APPROVAL_FIELDS, { timeoutMs }),
    mapLimit(ids, 10, async (id) => [id, await getApprovalIndex(id).catch(() => null)])
  ]);
  for (const [id, rec] of records) if (rec) index.set(id, rec);
  const approvals = fetched.issues.map((i) => toApproval(i, { config, siteUrl, ecoKey }));
  // A recorded approval that exists but could not be read right now must still block, not disappear.
  for (const id of fetched.unknown) {
    const rec = index.get(String(id));
    if (!rec || rec.ecoKey !== ecoKey) continue;
    approvals.push({
      key: rec.key || id,
      id: String(id),
      url: jira.issueUrl(siteUrl, rec.key || id),
      department: rec.department,
      departmentLabel: departmentLabelOf(config, rec.department, rec.departmentLabel),
      assignee: null,
      status: 'Unknown',
      statusId: null,
      statusCategory: 'indeterminate',
      resolution: null,
      done: false,
      revision: rec.revision || null,
      current: false,
      superseded: !!rec.superseded,
      state: 'pending',
      stateReason: 'RippleGuard could not read this approval right now.',
      signedBy: null,
      signedAt: null,
      genuine: true,
      unreadable: true,
      linked: false
    });
  }
  // Bind each approval to its creation record (department, revision and superseded come from the record).
  const mine = [];
  for (const a of approvals) {
    const rec = index.get(a.id);
    if (rec && rec.ecoKey !== ecoKey) continue; // another ECO's approval that happens to be linked here
    if (rec) {
      a.genuine = true;
      a.department = rec.department || a.department;
      a.departmentLabel = departmentLabelOf(config, a.department, rec.departmentLabel || a.departmentLabel);
      a.revision = rec.revision || null;
      // Only the creation record decides this: anyone can add the label, e.g. to discard a rejection.
      a.superseded = !!rec.superseded;
    }
    mine.push(a);
  }
  mine.sort((a, b) => Number(a.id) - Number(b.id));
  return { approvals: mine, index };
}

/** All approvals of an ECO (assessed against the ECO's current revision). */
export async function listApprovals(as, ecoKey, config) {
  const cfg = config || (await getConfig());
  const gate = await evaluateGate(ecoKey, { as, config: cfg, recordEvents: false });
  return gate.approvals || [];
}

/** The current change revision of an ECO, computed from its stored-or-inferred profile. */
export async function currentRevision(as, issue, config, analysed = null) {
  const { profile } = await getProfile(as, issue, config);
  return changeRevision(profile, analysed);
}

/**
 * How many supplier orders, service requests and ECOs for these parts were opened after the analysis.
 * Searched as the app and reported as a number only, so nothing restricted is named.
 */
async function openedSince(analysis, ecoKey, config, timeoutMs) {
  const since = Date.parse(analysis.createdAt);
  const parts = holdParts(analysis).slice(0, 15);
  if (!parts.length || !Number.isFinite(since)) return 0;
  const minutes = Math.max(1, Math.ceil((Date.now() - since) / 60000) + 1);
  const jql = `(${parts.map((p) => partClause(p)).join(' OR ')}) AND statusCategory != Done AND key != ${ecoKey} AND created >= "-${minutes}m"`;
  const found = await jira.searchJql('app', jql, { fields: [...TICKET_FIELDS, 'created'], max: 50, timeoutMs });
  const known = new Set([...(analysis.impacts?.tickets || []), ...(analysis.impacts?.conflicts || [])].map((t) => t.key));
  const fresh = found.filter((i) => !known.has(i.key) && Date.parse(i.fields?.created) > since);
  const { tickets, conflicts } = classifyTickets(fresh, { config, ecoKey, parts, siteUrl: '' });
  return tickets.filter((t) => t.kind !== 'work-item').length + conflicts.length;
}

/* ------------------------------------------------------------------- gate */

const notEcoGate = () => ({ state: 'not-eco', reasons: [], warnings: [], pending: [], approvals: [], revision: null, changes: [], checks: [] });

/**
 * Evaluate the release gate.
 * @param {string} issueKey
 * @param {{ as?: 'user'|'app', config?, analysis?, issue?, storedProfile?: boolean, actorAccountId?, recordEvents?: boolean,
 *           loaded?: { approvals, index }, timeoutMs?: number }} opts
 * @returns {Promise<object>} Gate (docs/ARCHITECTURE.md section 5)
 */
export async function evaluateGate(issueKey, opts = {}) {
  const as = opts.as || 'user';
  const config = opts.config || (await getConfig());
  const policy = config.approvalPolicy || {};
  const [analysis, issue, ecoIndex] = await Promise.all([
    opts.analysis !== undefined ? opts.analysis : getAnalysis(issueKey),
    hasGateFields(opts.issue) ? opts.issue : jira.getIssue(as, issueKey, jira.ISSUE_FIELDS),
    getEcoIndex(issueKey).catch(() => null)
  ]);
  const ecoKey = issue?.key || issueKey;
  const { profile, stored } = await getProfile(as, issue, config);
  // The approval label is only a hint: only a task RippleGuard created is exempt, so labelling an ECO can't exempt it.
  const isTask = issue?.id ? !!(await getApprovalIndex(String(issue.id)).catch(() => null)) : false;
  if (isTask || (!isEco(issue, { ...config, approvalLabel: '' }) && !stored && !opts.storedProfile && !analysis && !ecoIndex)) return notEcoGate();

  const current = changeRevision(profile, analysis?.revision);
  const loaded = opts.loaded || (await loadApprovals(as, ecoKey, config, { ecoIndex, timeoutMs: opts.timeoutMs }));
  const approvals = loaded.approvals.map((a) => ({ ...a }));

  // Who signed: the author of each completed approval's last status change (read as the app, so the result
  // does not depend on the viewer; the viewer can already see these tasks).
  const completed = approvals.filter((a) => a.genuine && a.done && !a.superseded);
  let signers = new Map();
  if (completed.length) {
    try {
      signers = await jira.lastStatusChanges('app', completed.map((a) => ({ id: a.id, key: a.key })), { timeoutMs: opts.timeoutMs });
    } catch (err) {
      logError('gate.signers', err, { ecoKey });
    }
  }

  const authorIds = authorIdsOf(issue);
  // Approvals created before this rule existed keep the terms they were given under.
  let editorIds = [];
  let editorsUnknown = false;
  if (policy.independentApprover && completed.some((a) => loaded.index.get(a.id)?.editorsExcluded)) {
    try {
      editorIds = await contentEditors(issue, { config, ecoIndex, timeoutMs: opts.timeoutMs });
    } catch (err) {
      logError('gate.editors', err, { ecoKey });
      editorsUnknown = true;
    }
  }
  const signedByOpen = new Set();
  for (const a of approvals) {
    if (!a.genuine) {
      a.current = false;
      a.state = 'invalid';
      a.stateReason = `${a.key} carries RippleGuard approval labels but has no RippleGuard creation record for ${ecoKey} (created by hand, copied, or by an earlier version), so it does not count.`;
      continue;
    }
    if (a.unreadable) {
      a.current = a.revision === current.id && !a.superseded;
      continue;
    }
    const sig = signers.get(a.id);
    // The last status change must be the one into the status the task is in now; otherwise the sign-off is unverifiable.
    const signer = sig && (!sig.to || !a.statusId || String(sig.to) === a.statusId) ? sig : null;
    // The assignee that counts is the one recorded at creation: re-assigning a task to yourself must not make you its approver.
    const rec = loaded.index.get(a.id);
    const created = rec && 'assignee' in rec ? { ...a, assignee: rec.assignee ? { accountId: rec.assignee, displayName: a.assignee?.accountId === rec.assignee ? a.assignee.displayName : null } : null } : a;
    const deptApprovers = approverIdsOf(config, a.department);
    const res = assessApproval(created, { revisionId: current.id, authorIds, editorIds: rec?.editorsExcluded ? editorIds : [], departmentApproverIds: deptApprovers, policy, signer });
    // With nobody designated for the department, one person may not sign off several departments.
    if (res.state === 'approved' && policy.assigneeMustSign && !created.assignee?.accountId && !deptApprovers.length) {
      if (signedByOpen.has(signer.accountId)) {
        res.state = 'invalid';
        res.reason = `${a.departmentLabel} approval was signed by ${signer.displayName || signer.accountId}, who already signed another department; with no approver designated, each department needs a different person. Configure approvers in the RippleGuard settings.`;
      }
      signedByOpen.add(signer.accountId);
    }
    a.state = res.state;
    a.stateReason = res.reason;
    a.current = res.state !== 'stale';
    if (a.done && signer?.accountId) {
      a.signedBy = { accountId: signer.accountId, displayName: signer.displayName || null, accountType: signer.accountType || null };
      a.signedAt = signer.at || null;
    }
  }

  const reasons = [];
  const warnings = [];
  const analysedRev = analysis?.revision?.id ? analysis.revision : null;
  let changes = [];
  if (!analysis) {
    if (config.requireAnalysisBeforeRelease) reasons.push('No RippleGuard impact analysis has been run for this ECO.');
  } else if (!analysedRev) {
    reasons.push('The stored impact analysis predates change-revision tracking. Re-run the impact analysis, then create the approvals.');
  } else if (analysedRev.id !== current.id) {
    changes = diffSnapshots(analysedRev.snapshot, current.snapshot);
    reasons.push(
      `The ECO changed after it was analysed (${describeChanges(changes) || 'material fields changed'}). Earlier sign-offs no longer count: re-run the impact analysis and create approvals for the new revision.`
    );
  }
  const revisionOk = !!analysedRev && analysedRev.id === current.id;
  const currentApprovals = approvals.filter((a) => a.genuine && a.current);
  const required = revisionOk ? (analysis.departments || []).filter((d) => d.required) : [];
  const missing = required.filter((d) => !currentApprovals.some((a) => a.department === d.id));
  if (missing.length) reasons.push(`Required approvals not yet created for this revision: ${missing.map((d) => d.label).join(', ')}.`);
  if (revisionOk && analysis.incomplete?.length) {
    reasons.push(`The impact analysis could not search ${analysis.incomplete.join(' and ')}, so approvals may be missing. Re-run it.`);
  }
  if (editorsUnknown) reasons.push('RippleGuard could not check who edited this ECO, so it cannot confirm the sign-offs are independent. Try again.');
  if (revisionOk && opts.checkNew !== false && statusCategoryOf(issue?.fields?.status) !== 'done') {
    const limit = opts.timeoutMs || 6000;
    const [added, docs] = await Promise.allSettled([
      openedSince(analysis, ecoKey, config, opts.timeoutMs),
      withTimeout(changedSince(analysis, ecoIndex?.docVersions, holdParts(analysis).slice(0, 15), { timeoutMs: limit }), limit, 'document versions')
    ]);
    if (added.status === 'rejected') {
      logError('gate.newItems', added.reason, { ecoKey });
      warnings.push('RippleGuard could not check for orders opened since the impact analysis.');
    } else if (added.value) reasons.push(`${added.value} new order(s), request(s) or ECO(s) for these parts were opened after the impact analysis. Re-run it so they are reviewed before release.`);
    if (docs.status === 'rejected') {
      logError('gate.documents', docs.reason, { ecoKey });
      warnings.push('RippleGuard could not check whether SOPs or other controlled documents changed since the impact analysis.');
    } else {
      if (docs.value.changed) reasons.push(`${docs.value.changed} controlled document(s) for these parts, such as an SOP or BOM, were changed or added after the impact analysis. Re-run it so the current text is reviewed before release.`);
      if (docs.value.unchecked) warnings.push(`${docs.value.unchecked} controlled document(s) could not be re-checked for changes since the impact analysis.`);
    }
  }
  // Deleting a rejected approval does not undo the rejection: whoever rejected has to approve, or the ECO has to change.
  const present = new Set(approvals.map((a) => a.id));
  for (const [id, rec] of loaded.index) {
    if (present.has(id) || !rec.rejectedBy || rec.ecoKey !== ecoKey || rec.revision !== current.id || rec.superseded) continue;
    if (currentApprovals.some((a) => a.department === rec.department && a.state === 'approved' && a.signedBy?.accountId === rec.rejectedBy)) continue;
    reasons.push(`${departmentLabelOf(config, rec.department, rec.departmentLabel)} rejected this revision (${rec.key || id}) and that task was deleted. The same approver must sign its replacement, or the ECO must change.`);
  }
  for (const a of currentApprovals) {
    if (a.state === 'approved') continue;
    if (a.state === 'pending') {
      reasons.push(
        a.unreadable
          ? `${a.departmentLabel} approval ${a.key} could not be read right now.`
          : `${a.departmentLabel} approval pending (${a.key}, ${a.assignee?.displayName ? `assignee: ${a.assignee.displayName}` : 'unassigned'}, status: ${a.status}).`
      );
    } else reasons.push(`${a.stateReason || `${a.departmentLabel} approval is ${a.state}.`} (${a.key})`);
  }

  if (analysis && (analysis.capabilities?.confluence === false || (analysis.warnings || []).some((w) => /search (for open tickets )?failed|not searched/i.test(w)))) {
    warnings.push('The impact analysis ran with an incomplete search, so departments may be missing. Re-run it before relying on this gate.');
  }

  if (analysis?.hiddenDocuments) {
    warnings.push(`${analysis.hiddenDocuments} document(s) that mention these parts were hidden from the person who ran the analysis, so a department may be missing.`);
  }

  const ageDays = analysis?.createdAt ? Math.floor((Date.now() - Date.parse(analysis.createdAt)) / 864e5) : 0;
  if (ageDays >= STALE_ANALYSIS_DAYS && statusCategoryOf(issue?.fields?.status) !== 'done') {
    warnings.push(`The impact analysis is ${ageDays} days old. Orders or documents added since then are not covered: re-run it before release.`);
  }

  const conflicts = analysis?.impacts?.conflicts || [];
  const hiddenConflicts = Number(analysis?.restricted?.conflicts) || 0; // viewer-redacted copies
  for (const c of conflicts) warnings.push(`Conflicting ECO ${c.key} (${c.status}) also changes ${(c.sharedParts || []).join(', ') || 'the same part'}.`);
  if (hiddenConflicts) warnings.push(`Conflicting ECO(s) you can't view (${hiddenConflicts}) also change these parts.`);
  for (const a of approvals) {
    if (a.genuine && !a.current && !a.done) warnings.push(`${a.departmentLabel} approval ${a.key} belongs to an earlier revision and is still open; it no longer counts and can be closed.`);
    if (!a.genuine) warnings.push(`${a.key} looks like a RippleGuard approval but was not created by RippleGuard for this ECO; it is ignored.`);
  }

  const approvedCount = currentApprovals.filter((a) => a.state === 'approved').length;
  const invalid = currentApprovals.filter((a) => a.state === 'invalid');
  const rejected = currentApprovals.filter((a) => a.state === 'rejected');
  const checks = [
    {
      id: 'analysis',
      label: 'Impact analysis on record',
      ok: !!analysis || !config.requireAnalysisBeforeRelease,
      detail: analysis ? `Analysed ${String(analysis.createdAt || '').slice(0, 16).replace('T', ' ')}` : config.requireAnalysisBeforeRelease ? 'Not run yet' : 'Not run (not required by the configuration)'
    },
    {
      id: 'revision',
      label: 'ECO unchanged since analysis',
      ok: !analysis ? !config.requireAnalysisBeforeRelease : revisionOk,
      detail: !analysis ? 'No analysed revision' : !analysedRev ? 'Analysis predates revision tracking' : changes.length ? describeChanges(changes) : `Revision ${analysedRev.number ?? 1} (${analysedRev.id})`
    },
    {
      id: 'approvals',
      label: 'Required approvals signed',
      ok: (analysis ? revisionOk && !missing.length : !config.requireAnalysisBeforeRelease) && currentApprovals.every((a) => a.state === 'approved'),
      detail: revisionOk
        ? `${approvedCount} of ${Math.max(required.length, currentApprovals.length)} approved${rejected.length ? `, ${rejected.length} rejected` : ''}${missing.length ? `, ${missing.length} not created` : ''}`
        : 'Waiting for an analysis of the current revision'
    },
    {
      id: 'independence',
      label: 'Sign-offs are independent and eligible',
      ok: !invalid.length,
      detail: invalid.length ? `${invalid.length} sign-off(s) not accepted` : policy.independentApprover ? 'Author excluded; assignee or configured approver; humans only' : 'Policy checks passed'
    },
    {
      id: 'conflicts',
      label: 'No conflicting open ECOs',
      ok: !conflicts.length && !hiddenConflicts,
      blocking: false,
      detail: conflicts.length + hiddenConflicts ? `${conflicts.length + hiddenConflicts} conflicting ECO(s) (warning only)` : 'None found'
    }
  ];

  const gate = {
    state: reasons.length ? 'blocked' : 'ready',
    reasons,
    warnings,
    pending: currentApprovals.filter((a) => a.state !== 'approved'),
    approvals,
    revision: analysedRev ? { id: analysedRev.id, number: analysedRev.number ?? 1 } : null,
    currentRevision: { id: current.id },
    changes,
    checks,
    conflictCount: conflicts.length + hiddenConflicts
  };
  if (opts.recordEvents !== false) {
    await persistGateOutcome(ecoKey, gate, { analysis, ecoIndex, config });
  }
  return gate;
}

/**
 * Record what an evaluation established: approval decisions (once each, signed by their signer), the parts'
 * pending-approval lists and the last gate state (read by the validator's failure policy). Never throws.
 */
export async function persistGateOutcome(ecoKey, gate, { analysis, ecoIndex, config } = {}) {
  try {
    for (const a of gate.approvals || []) {
      if (!a.genuine || !a.current || !a.done || !a.signedAt || !['approved', 'rejected'].includes(a.state)) continue;
      const rec = await getApprovalIndex(a.id);
      const rejectedBy = a.state === 'rejected' ? a.signedBy?.accountId || null : null;
      if (rec && (rec.rejectedBy || null) !== rejectedBy) await setApprovalIndex(a.id, { ...rec, rejectedBy });
      const decisionId = `${a.id}|${a.state}|${a.signedAt}`;
      if (!(await claimDecision(ecoKey, decisionId))) continue;
      const who = a.signedBy?.displayName || a.signedBy?.accountId || 'unknown';
      const ev = await appendLedgerSafe(ecoKey, {
        type: a.state === 'approved' ? 'APPROVAL_COMPLETED' : 'APPROVAL_REJECTED',
        actorAccountId: a.signedBy?.accountId || null,
        summary: `${a.departmentLabel} approval ${a.state === 'approved' ? 'signed' : 'rejected'} by ${who} (${a.key}, status ${a.status}${a.resolution ? ` / ${a.resolution}` : ''})`,
        data: {
          key: a.key,
          department: a.department,
          revision: a.revision,
          status: a.status,
          resolution: a.resolution,
          signedBy: a.signedBy?.accountId || null,
          signedAt: a.signedAt,
          assignee: a.assignee?.accountId || null
        }
      });
      if (!ev) await releaseDecision(ecoKey, decisionId); // retry on the next evaluation
    }
  } catch (err) {
    logError('gate.decisions', err, { ecoKey });
  }
  const pendingLabels = unique([
    ...(gate.pending || []).map((a) => a.departmentLabel),
    ...((analysis?.departments || []).filter((d) => d.required && !(gate.approvals || []).some((a) => a.current && a.department === d.id)).map((d) => d.label))
  ]);
  try {
    const parts = ecoIndex?.parts?.length ? ecoIndex.parts : holdParts(analysis);
    if (parts.length) await updateHoldsForEco(ecoKey, parts, { pendingApprovals: pendingLabels });
  } catch (err) {
    logError('gate.holds', err, { ecoKey });
  }
  try {
    await setGateState(ecoKey, {
      state: gate.state,
      revisionId: gate.currentRevision?.id || null,
      analysedRevisionId: gate.revision?.id || null,
      pendingCount: pendingLabels.length,
      reasons: (gate.reasons || []).slice(0, 8).map((r) => truncate(r, 300))
    });
  } catch (err) {
    logError('gate.state', err, { ecoKey });
  }
}

export function holdParts(analysis) {
  return unique([analysis?.parts?.current, ...(analysis?.profile?.additionalParts || [])].filter(Boolean));
}

/* ------------------------------------------------------- create approvals */

/** Everyone in the project can read the task, so document titles and other work item keys stay in the panel. */
function publicReason(dept) {
  const why = dept.reason || 'Required by the RippleGuard impact analysis.';
  const short = why.replace(/ must be revised \(.*\)/s, ' must be revised').replace(/ \((?:[A-Z][A-Z0-9_]*-\d+(?:, )?)+\)/g, '');
  return short === why ? why : `${short} The RippleGuard panel on the ECO lists them, as far as you may see them.`;
}

function approvalDescription({ dept, ecoKey, ecoUrl, ecoSummary, analysis, revision }) {
  const parts = analysis.parts || {};
  const snap = revision.snapshot || {};
  const fff = ['form', 'fit', 'function'].filter((k) => snap[k]).join('/') || 'none';
  const checklist = [
    `Review the impact analysis on ${ecoKey} (risk ${analysis.risk?.score ?? '?'} / ${analysis.risk?.band || 'unknown'}).`,
    parts.current ? `Confirm the change ${parts.current}${parts.proposed ? ` → ${parts.proposed}` : ''} is acceptable for ${dept.label}.` : `Confirm the change is acceptable for ${dept.label}.`,
    'Record objective evidence (test results, supplier documents, updated procedures) in a comment.',
    'Sign off by moving this work item to Done yourself. To refuse, use a Rejected / Declined status or resolution.'
  ];
  if (dept.id === 'procurement') checklist.splice(2, 0, 'Review open purchase orders and supplier stock for the current part.');
  if (dept.id === 'quality') checklist.splice(2, 0, 'Decide on requalification (FAI / PPAP / validation) and inventory disposition.');
  if (dept.id === 'safety') checklist.splice(2, 0, 'Confirm safety-critical characteristics and any required re-testing.');
  if (dept.id === 'documentControl') checklist.splice(2, 0, 'Release revised SOPs / work instructions with the ECO number in the revision history.');
  return adf.doc(
    adf.p(adf.strong(`${dept.label} approval required`), ` for ${ecoKey}: ${ecoSummary || ''}`),
    adf.p(adf.strong('Why: '), publicReason(dept)),
    adf.p(
      adf.strong(`What you are signing (revision ${revision.number}, ${revision.id}): `),
      `${snap.currentPart || parts.current || '?'}${snap.proposedPart ? ` → ${snap.proposedPart}` : ''}; change type ${snap.changeType || '?'}; form/fit/function affected: ${fff}; ` +
        `interchangeable: ${snap.interchangeable === null || snap.interchangeable === undefined ? 'unknown' : snap.interchangeable ? 'yes' : 'no'}; safety-critical: ${snap.safetyCritical ? 'yes' : 'no'}; effectivity: ${snap.effectivity || 'immediate'}.`
    ),
    adf.h(3, 'Checklist'),
    adf.bullets(checklist),
    adf.p('ECO: ', adf.link(ecoKey, ecoUrl)),
    adf.p('Created by RippleGuard. This approval gates the production release of this revision of the ECO. If the ECO is changed later, this sign-off no longer counts and a new approval is created.')
  );
}

/** Find the sub-task issue type of a project, or null. */
async function findSubtaskType(as, projectKey) {
  const types = await jira.getCreatableIssueTypes(as, projectKey);
  return { subtask: types.find((t) => t.subtask) || null, standard: jira.pickStandardType(types) };
}

/**
 * Create the missing approvals for every required department of the analysed revision, and mark approvals of
 * earlier revisions as superseded. Idempotent; concurrent calls for one ECO are serialised.
 * @returns {Promise<{ created, existing, superseded, gate, warnings }>}
 */
export async function createApprovals({ issueKey, accountId = null, as = 'user' }) {
  const config = await getConfig();
  const analysis = await getAnalysis(issueKey);
  if (!analysis) throw new AppError(ErrorCodes.VALIDATION, `Run the impact analysis on ${issueKey} before creating approvals.`);
  const issue = await jira.getIssue(as, issueKey, jira.ISSUE_FIELDS);
  const ecoKey = issue.key;
  const revision = analysis.revision;
  if (!revision?.id) {
    throw new AppError(ErrorCodes.VALIDATION, `The stored analysis of ${ecoKey} predates change-revision tracking. Re-run the impact analysis, then create the approvals.`);
  }
  const current = await currentRevision(as, issue, config, revision);
  if (current.id !== revision.id) {
    const changes = diffSnapshots(revision.snapshot, current.snapshot);
    throw new AppError(
      ErrorCodes.VALIDATION,
      `${ecoKey} changed after it was analysed (${describeChanges(changes) || 'material fields changed'}). Re-run the impact analysis first, so the approvals are routed for the current revision.`
    );
  }

  const lockName = `approvals:${ecoKey}`;
  const token = await acquireLock(lockName);
  if (!token) throw new AppError(ErrorCodes.VALIDATION, `Approvals for ${ecoKey} are being created by another request right now. Refresh in a moment.`);
  try {
    const siteUrl = await jira.getSiteUrl(as);
    const ecoUrl = jira.issueUrl(siteUrl, ecoKey);
    const projectKey = issue.fields?.project?.key;
    const policy = config.approvalPolicy || {};
    const warnings = [];
    const ecoIndex = await getEcoIndex(ecoKey);
    const editors = policy.independentApprover
      ? await contentEditors(issue, { config, ecoIndex }).catch((err) => {
          logError('approvals.editors', err, { ecoKey });
          return []; // the gate checks again before release
        })
      : [];
    const authorIds = unique([...authorIdsOf(issue), ...editors]);
    const loaded = await loadApprovals(as, ecoKey, config, { ecoIndex });

    // 1. Supersede approvals RippleGuard created for other revisions of this ECO.
    const stale = loaded.approvals.filter((a) => a.genuine && !a.unreadable && a.revision !== revision.id && !a.superseded);
    const superseded = [];
    for (const a of stale) {
      const rec = loaded.index.get(a.id) || {};
      await setApprovalIndex(a.id, { ...rec, superseded: true, supersededAt: new Date().toISOString(), supersededBy: revision.id });
      a.superseded = true;
      superseded.push(a);
      try {
        await jira.addLabels('app', a.key, [SUPERSEDED_LABEL]);
      } catch (err) {
        logError('approvals.supersedeLabel', err, { key: a.key });
      }
    }
    if (superseded.length) {
      await appendLedgerSafe(ecoKey, {
        type: 'APPROVALS_SUPERSEDED',
        actorAccountId: accountId,
        summary: `${superseded.length} approval(s) of an earlier revision superseded by revision ${revision.number ?? '?'} (${revision.id}): ${superseded.map((a) => `${a.departmentLabel} ${a.key}`).join(', ')}`,
        data: { revision: revision.id, approvals: superseded.map((a) => ({ key: a.key, department: a.department, revision: a.revision, state: a.done ? 'completed' : 'open' })) }
      });
    }

    // 2. Create what is missing for the analysed revision.
    const existing = loaded.approvals.filter((a) => a.genuine && a.revision === revision.id && !a.superseded);
    const have = new Set(existing.map((a) => a.department));
    const required = (analysis.departments || []).filter((d) => d.required && !have.has(d.id));
    const created = [];
    if (required.length) {
      const { subtask, standard } = await findSubtaskType(as, projectKey);
      if (!subtask && !standard) throw new AppError(ErrorCodes.VALIDATION, `No issue type in ${projectKey} can be used for approval tasks.`);
      if (!subtask) warnings.push(`Project ${projectKey} has no sub-task type; approvals were created as linked ${standard.name} work items.`);
      const number = Number(revision.number) || 1;

      const results = await mapLimitSettled(required, 3, async (dept) => {
        let approver = dept.approver?.accountId ? dept.approver : null;
        if (approver && policy.independentApprover && authorIds.includes(approver.accountId)) {
          warnings.push(`${dept.label}: ${approver.displayName || 'the suggested approver'} raised or edited this ECO and cannot approve it, so the approval is unassigned.`);
          approver = null;
        }
        const fields = {
          project: { key: projectKey },
          issuetype: { id: String((subtask || standard).id) },
          summary: `[RippleGuard] ${dept.label} approval: ${ecoKey}${number >= 2 ? ` (rev ${number})` : ''}`,
          labels: [config.approvalLabel, deptLabel(dept.id), revLabel(revision.id)],
          description: approvalDescription({ dept, ecoKey, ecoUrl, ecoSummary: issue.fields?.summary, analysis, revision: { ...revision, number } })
        };
        if (subtask) fields.parent = { key: ecoKey };
        if (approver) fields.assignee = { accountId: approver.accountId };
        const res = await jira.createIssueResilient(as, fields, ['assignee', 'description']);
        const record = {
          ecoKey,
          key: res.key,
          department: dept.id,
          departmentLabel: dept.label,
          revision: revision.id,
          revisionNumber: number,
          createdAt: new Date().toISOString(),
          createdBy: accountId,
          assignee: approver && !res.dropped?.includes('assignee') ? approver.accountId : null,
          superseded: false,
          editorsExcluded: true
        };
        try {
          await setApprovalIndex(String(res.id), record);
        } catch (err) {
          logError('approvals.index', err, { key: res.key });
          await setApprovalIndex(String(res.id), record); // one retry; a task without a record never counts
        }
        if (res.dropped?.includes('assignee')) warnings.push(`${dept.label}: ${approver?.displayName || 'the approver'} is not assignable in ${projectKey}; the approval is unassigned.`);
        if (!subtask) {
          try {
            await jira.linkIssues(as, ecoKey, res.key, ['Relates', 'Blocks']);
          } catch (err) {
            logError('approvals.link', err, { ecoKey, task: res.key });
            warnings.push(`${res.key} could not be linked to ${ecoKey}: ${err.message}`);
          }
        }
        return {
          key: res.key,
          id: String(res.id),
          url: jira.issueUrl(siteUrl, res.key),
          department: dept.id,
          departmentLabel: dept.label,
          assignee: approver && !res.dropped?.includes('assignee') ? { accountId: approver.accountId, displayName: approver.displayName || null } : null,
          status: 'Open',
          statusId: null,
          statusCategory: 'new',
          resolution: null,
          done: false,
          revision: revision.id,
          current: true,
          superseded: false,
          state: 'pending',
          stateReason: null,
          signedBy: null,
          signedAt: null,
          genuine: true,
          linked: !subtask
        };
      });
      results.forEach((r, i) => {
        if (r.ok) created.push(r.value);
        else {
          logError('approvals.create', r.error, { ecoKey, dept: required[i].id });
          warnings.push(`${required[i].label} approval could not be created: ${r.error.message}`);
        }
      });
    }

    if (created.length) {
      await updateEcoIndex(ecoKey, (prev) => ({ approvalIds: unique([...(prev.approvalIds || []), ...created.map((a) => a.id)]).slice(-200) })).catch((err) =>
        logError('approvals.ecoIndex', err, { ecoKey })
      );
      await appendLedgerSafe(ecoKey, {
        type: 'APPROVALS_CREATED',
        actorAccountId: accountId,
        summary: `Created ${created.length} approval(s) for revision ${revision.number ?? 1}: ${created.map((a) => `${a.departmentLabel} (${a.key})`).join(', ')}`,
        data: {
          revision: revision.id,
          approvals: created.map((a) => ({ key: a.key, department: a.department, assignee: a.assignee?.accountId || null })),
          linked: created.some((a) => a.linked)
        }
      });
    }

    const loadedAfter = { approvals: [...loaded.approvals, ...created], index: new Map(loaded.index) };
    for (const a of created) loadedAfter.index.set(a.id, { ecoKey, department: a.department, revision: revision.id, superseded: false, assignee: a.assignee?.accountId || null, editorsExcluded: true });
    const gate = await evaluateGate(ecoKey, { as, config, analysis, issue, actorAccountId: accountId, loaded: loadedAfter });
    log('approvals.done', { ecoKey, created: created.length, existing: existing.length, superseded: superseded.length });
    const byId = new Map(gate.approvals.map((a) => [a.id, a]));
    return {
      created: created.map((a) => byId.get(a.id) || a),
      existing: existing.map((a) => byId.get(a.id) || a),
      superseded: superseded.map((a) => byId.get(a.id) || a),
      gate,
      warnings
    };
  } finally {
    await releaseLock(lockName, token);
  }
}

/* ---------------------------------------------------- approval → its ECO */

/** The ECO an approval task belongs to, from its creation record (null when RippleGuard did not create it). */
export async function ecoOfApproval(issueId) {
  const rec = await getApprovalIndex(String(issueId)).catch(() => null);
  return rec?.ecoKey || null;
}
