/**
 * Approval sub-tasks (or linked tasks) per required department, and the release gate.
 * See docs/ARCHITECTURE.md section 6.
 */
import { adf } from '../domain/index.js';
import { AppError, ErrorCodes, ProductError, mapLimitSettled, log, logError } from './http.js';
import * as jira from './jira.js';
import { isEco } from './ecoProfile.js';
import {
  getConfig,
  getAnalysis,
  updateHoldsForEco,
  appendLedgerSafe,
  getRecordedDoneApprovals,
  setRecordedDoneApprovals
} from './storage.js';
import { quote, statusCategoryOf } from './util.js';

const DEPT_LABEL_PREFIX = 'rg-dept-';
const APPROVAL_FIELDS = ['summary', 'status', 'labels', 'assignee', 'parent', 'issuetype'];

/** Jira labels cannot contain spaces; department ids are camelCase identifiers. */
export const deptLabel = (deptId) => `${DEPT_LABEL_PREFIX}${String(deptId).replace(/[^A-Za-z0-9_-]/g, '')}`;

function toApproval(issue, config, siteUrl) {
  const f = issue.fields || {};
  const labels = f.labels || [];
  const deptTag = labels.find((l) => l.startsWith(DEPT_LABEL_PREFIX));
  const department = deptTag ? deptTag.slice(DEPT_LABEL_PREFIX.length) : null;
  const fromSummary = (String(f.summary || '').match(/\]\s*(.+?) approval:/) || [])[1] || null;
  const departmentLabel = (department && config.departments?.[department]?.label) || fromSummary || department || 'Approval';
  return {
    key: issue.key,
    id: String(issue.id),
    url: jira.issueUrl(siteUrl, issue.key),
    department: department || 'unknown',
    departmentLabel,
    assignee: f.assignee ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName || null } : null,
    status: f.status?.name || 'Unknown',
    done: statusCategoryOf(f.status) === 'done',
    linked: !f.parent
  };
}

/** JQL that finds every RippleGuard approval for an ECO (sub-tasks and linked fallback tasks). */
export function approvalsJql(ecoKey, config) {
  const label = quote(config.approvalLabel || 'rippleguard-approval');
  return `labels = ${label} AND (parent = ${ecoKey} OR issue in linkedIssues(${quote(ecoKey)}))`;
}

/** All approvals of an ECO. */
export async function listApprovals(as, ecoKey, config) {
  const cfg = config || (await getConfig());
  const siteUrl = await jira.getSiteUrl(as);
  let issues;
  try {
    issues = await jira.searchJql(as, approvalsJql(ecoKey, cfg), { fields: APPROVAL_FIELDS, max: 50 });
  } catch (err) {
    // linkedIssues() fails on some sites for issues without links in very old indexes; retry sub-task only
    if (err instanceof ProductError && err.status === 400) {
      issues = await jira.searchJql(as, `labels = ${quote(cfg.approvalLabel)} AND parent = ${ecoKey}`, { fields: APPROVAL_FIELDS, max: 50 });
    } else throw err;
  }
  return issues.map((i) => toApproval(i, cfg, siteUrl));
}

function approvalDescription({ dept, ecoKey, ecoUrl, ecoSummary, analysis }) {
  const parts = analysis.parts || {};
  const checklist = [
    `Review the impact analysis on ${ecoKey} (risk ${analysis.risk?.score ?? '?'} / ${analysis.risk?.band || 'unknown'}).`,
    parts.current ? `Confirm the change ${parts.current}${parts.proposed ? ` → ${parts.proposed}` : ''} is acceptable for ${dept.label}.` : `Confirm the change is acceptable for ${dept.label}.`,
    'Record objective evidence (test results, supplier documents, updated procedures) in a comment.',
    'Transition this work item to Done to sign off.'
  ];
  if (dept.id === 'procurement') checklist.splice(2, 0, 'Review open purchase orders and supplier stock for the current part.');
  if (dept.id === 'quality') checklist.splice(2, 0, 'Decide on requalification (FAI / PPAP / validation) and inventory disposition.');
  if (dept.id === 'safety') checklist.splice(2, 0, 'Confirm safety-critical characteristics and any required re-testing.');
  if (dept.id === 'documentControl') checklist.splice(2, 0, 'Release revised SOPs / work instructions with the ECO number in the revision history.');
  return adf.doc(
    adf.p(adf.strong(`${dept.label} approval required`), ` for ${ecoKey}: ${ecoSummary || ''}`),
    adf.p(adf.strong('Why: '), dept.reason || 'Required by the RippleGuard impact analysis.'),
    adf.h(3, 'Checklist'),
    adf.bullets(checklist),
    adf.p('ECO: ', adf.link(ecoKey, ecoUrl)),
    adf.p('Created by RippleGuard. This approval gates the production release of the ECO.')
  );
}

/** Find the sub-task issue type of a project, or null. */
async function findSubtaskType(as, projectKey) {
  const types = await jira.getCreatableIssueTypes(as, projectKey);
  return { subtask: types.find((t) => t.subtask) || null, standard: jira.pickStandardType(types) };
}

/**
 * Create the missing approval sub-tasks for every required department. Idempotent.
 * @returns {Promise<{ created, existing, gate, warnings }>}
 */
export async function createApprovals({ issueKey, accountId = null, as = 'user' }) {
  const config = await getConfig();
  const analysis = await getAnalysis(issueKey);
  if (!analysis) throw new AppError(ErrorCodes.VALIDATION, `Run the impact analysis on ${issueKey} before creating approvals.`);
  const issue = await jira.getIssue(as, issueKey, ['summary', 'project', 'issuetype', 'labels', 'status']);
  const siteUrl = await jira.getSiteUrl(as);
  const ecoUrl = jira.issueUrl(siteUrl, issue.key);
  const projectKey = issue.fields?.project?.key;
  const warnings = [];

  const existing = await listApprovals(as, issue.key, config);
  const have = new Set(existing.map((a) => a.department));
  const required = (analysis.departments || []).filter((d) => d.required && !have.has(d.id));

  const created = [];
  if (required.length) {
    const { subtask, standard } = await findSubtaskType(as, projectKey);
    if (!subtask && !standard) throw new AppError(ErrorCodes.VALIDATION, `No issue type in ${projectKey} can be used for approval tasks.`);
    if (!subtask) warnings.push(`Project ${projectKey} has no sub-task type; approvals were created as linked ${standard.name} work items.`);

    const results = await mapLimitSettled(required, 3, async (dept) => {
      const fields = {
        project: { key: projectKey },
        issuetype: { id: String((subtask || standard).id) },
        summary: `[RippleGuard] ${dept.label} approval: ${issue.key}`,
        labels: [config.approvalLabel, deptLabel(dept.id)],
        description: approvalDescription({ dept, ecoKey: issue.key, ecoUrl, ecoSummary: issue.fields?.summary, analysis })
      };
      if (subtask) fields.parent = { key: issue.key };
      if (dept.approver?.accountId) fields.assignee = { accountId: dept.approver.accountId };
      const res = await jira.createIssueResilient(as, fields, ['assignee', 'description']);
      if (res.dropped?.includes('assignee')) warnings.push(`${dept.label}: ${dept.approver?.displayName || 'the approver'} is not assignable in ${projectKey}; the approval is unassigned.`);
      if (!subtask) {
        try {
          await jira.linkIssues(as, issue.key, res.key, ['Relates', 'Blocks']);
        } catch (err) {
          logError('approvals.link', err, { ecoKey: issue.key, task: res.key });
          warnings.push(`${res.key} could not be linked to ${issue.key}: ${err.message}`);
        }
      }
      return {
        key: res.key,
        id: String(res.id),
        url: jira.issueUrl(siteUrl, res.key),
        department: dept.id,
        departmentLabel: dept.label,
        assignee: dept.approver?.accountId && !res.dropped?.includes('assignee') ? { accountId: dept.approver.accountId, displayName: dept.approver.displayName || null } : null,
        status: 'Open',
        done: false,
        linked: !subtask
      };
    });
    results.forEach((r, i) => {
      if (r.ok) created.push(r.value);
      else {
        logError('approvals.create', r.error, { ecoKey: issue.key, dept: required[i].id });
        warnings.push(`${required[i].label} approval could not be created: ${r.error.message}`);
      }
    });
  }

  if (created.length) {
    await appendLedgerSafe(issue.key, {
      type: 'APPROVALS_CREATED',
      actorAccountId: accountId,
      summary: `Created ${created.length} approval(s): ${created.map((a) => `${a.departmentLabel} (${a.key})`).join(', ')}`,
      data: { approvals: created.map((a) => ({ key: a.key, department: a.department, assignee: a.assignee?.accountId || null })), linked: created.some((a) => a.linked) }
    });
  }
  const all = [...existing, ...created];
  await updateHoldsForEco(issue.key, holdParts(analysis), { pendingApprovals: all.filter((a) => !a.done).map((a) => a.departmentLabel) }).catch((err) =>
    logError('approvals.holds', err)
  );
  const gate = await evaluateGate(issue.key, { as, config, analysis, approvals: all, issue, actorAccountId: accountId });
  log('approvals.done', { ecoKey: issue.key, created: created.length, existing: existing.length });
  return { created, existing, gate, warnings };
}

function holdParts(analysis) {
  return [analysis?.parts?.current, ...(analysis?.profile?.additionalParts || [])].filter(Boolean);
}

/**
 * Evaluate the release gate.
 * @param {string} issueKey
 * @param {{ as?: 'user'|'app', config?, analysis?, approvals?, issue?, actorAccountId?, recordEvents?: boolean }} opts
 * @returns {Promise<{ state: 'ready'|'blocked'|'not-eco', reasons: string[], pending: any[], warnings: string[], approvals: any[] }>}
 */
export async function evaluateGate(issueKey, opts = {}) {
  const as = opts.as || 'user';
  const config = opts.config || (await getConfig());
  const [analysis, issue] = await Promise.all([
    opts.analysis !== undefined ? opts.analysis : getAnalysis(issueKey),
    opts.issue || jira.getIssue(as, issueKey, ['summary', 'labels', 'issuetype', 'status'])
  ]);
  const detected = isEco(issue, config) || !!opts.storedProfile;
  if (!detected && !analysis) return { state: 'not-eco', reasons: [], pending: [], warnings: [], approvals: [] };

  const approvals = opts.approvals || (await listApprovals(as, issueKey, config));
  const reasons = [];
  const warnings = [];
  if (!analysis && config.requireAnalysisBeforeRelease) reasons.push('No RippleGuard impact analysis has been run for this ECO.');

  const pending = approvals.filter((a) => !a.done);
  for (const a of pending) {
    reasons.push(`${a.departmentLabel} approval pending (${a.key}, ${a.assignee?.displayName ? `assignee: ${a.assignee.displayName}` : 'unassigned'}, status: ${a.status}).`);
  }
  const routed = new Set(approvals.map((a) => a.department));
  const unrouted = (analysis?.departments || []).filter((d) => d.required && !routed.has(d.id));
  if (unrouted.length) {
    reasons.push(`Required approvals not yet created: ${unrouted.map((d) => d.label).join(', ')}.`);
  }
  for (const c of analysis?.impacts?.conflicts || []) {
    warnings.push(`Conflicting ECO ${c.key} (${c.status}) also changes ${(c.sharedParts || []).join(', ') || 'the same part'}.`);
  }

  // Ledger: newly completed approvals (deduplicated by approval key)
  if (opts.recordEvents !== false) {
    await recordCompletedApprovals(issueKey, approvals, opts.actorAccountId || null);
  }
  return { state: reasons.length ? 'blocked' : 'ready', reasons, pending, warnings, approvals };
}

async function recordCompletedApprovals(ecoKey, approvals, actorAccountId) {
  try {
    const done = approvals.filter((a) => a.done);
    if (!done.length) return;
    const recorded = new Set(await getRecordedDoneApprovals(ecoKey));
    const fresh = done.filter((a) => !recorded.has(a.key));
    if (!fresh.length) return;
    for (const a of fresh) {
      await appendLedgerSafe(ecoKey, {
        type: 'APPROVAL_COMPLETED',
        actorAccountId,
        summary: `${a.departmentLabel} approval completed (${a.key}${a.assignee?.displayName ? ` by ${a.assignee.displayName}` : ''})`,
        data: { key: a.key, department: a.department, assignee: a.assignee?.accountId || null, status: a.status }
      });
      recorded.add(a.key);
    }
    await setRecordedDoneApprovals(ecoKey, Array.from(recorded));
    const analysis = await getAnalysis(ecoKey);
    if (analysis) await updateHoldsForEco(ecoKey, holdParts(analysis), { pendingApprovals: approvals.filter((x) => !x.done).map((x) => x.departmentLabel) });
  } catch (err) {
    logError('approvals.recordCompleted', err, { ecoKey });
  }
}
