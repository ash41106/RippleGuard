/**
 * Approval decision rules (pure). An approval sub-task only counts as a sign-off when it is
 *  1. for the analysed revision of the ECO (not stale / superseded),
 *  2. in a done-category status that is not a rejection (status or resolution name), and
 *  3. signed (moved into that status) by an eligible person: a human, independent of the ECO's author,
 *     and the assignee or a configured approver of the department.
 * See docs/ARCHITECTURE.md section 6.
 */
import { DEFAULT_CONFIG } from './config.js';
import { arr, obj, str } from './util.js';

/** @typedef {'pending'|'approved'|'rejected'|'invalid'|'stale'} ApprovalState */

function rejectionRegExp(policy) {
  const src = str(obj(policy).rejectionPattern) || DEFAULT_CONFIG.approvalPolicy.rejectionPattern;
  try {
    return new RegExp(src, 'i');
  } catch {
    return new RegExp(DEFAULT_CONFIG.approvalPolicy.rejectionPattern, 'i');
  }
}

/** True when a done status / resolution name means "refused". */
export function isRejection(statusName, resolutionName, policy) {
  const re = rejectionRegExp(policy);
  return re.test(str(statusName)) || re.test(str(resolutionName));
}

const nameOf = (person) => str(person?.displayName) || str(person?.accountId) || 'someone';

/**
 * Assess one approval.
 * @param {object} approval { statusCategory, status, resolution, revision, superseded, assignee, department, departmentLabel }
 * @param {object} ctx
 * @param {string|null} ctx.revisionId          analysed revision id (null = unknown, revision not enforced)
 * @param {string[]} [ctx.authorIds]            ECO reporter / creator account ids
 * @param {string[]} [ctx.editorIds]            people who edited the content of the ECO
 * @param {string[]} [ctx.departmentApproverIds] configured approvers of the approval's department
 * @param {object} [ctx.policy]                 config.approvalPolicy
 * @param {{accountId:string, displayName?:string, accountType?:string, at?:string}|null} [ctx.signer] who moved it into its done status
 * @param {boolean} [ctx.signerUnknown]         the signer could not be looked up (treated as unverifiable)
 * @returns {{ state: ApprovalState, reason: string|null, decision: 'approved'|'rejected'|null }}
 */
export function assessApproval(approval, ctx = {}) {
  const a = obj(approval);
  const policy = { ...DEFAULT_CONFIG.approvalPolicy, ...obj(ctx.policy) };
  const label = str(a.departmentLabel) || 'This';
  if (a.superseded) return { state: 'stale', reason: `${label} approval was superseded by a later revision of the ECO.`, decision: null };
  if (ctx.revisionId && str(a.revision) !== str(ctx.revisionId)) {
    return {
      state: 'stale',
      reason: a.revision ? `${label} approval was given for an earlier revision of the ECO; the change has been edited since.` : `${label} approval is not bound to an ECO revision.`,
      decision: null,
    };
  }
  if (a.statusCategory !== 'done') return { state: 'pending', reason: null, decision: null };
  if (isRejection(a.status, a.resolution, policy)) {
    return { state: 'rejected', reason: `${label} approval was refused (${[a.status, a.resolution].filter(Boolean).join(' / ')}).`, decision: 'rejected' };
  }
  const signer = ctx.signer || null;
  if (!signer || !str(signer.accountId)) {
    return { state: 'invalid', reason: `${label} approval has no verifiable sign-off: RippleGuard could not determine who completed it.`, decision: 'approved' };
  }
  if (policy.requireHuman && signer.accountType && signer.accountType !== 'atlassian') {
    return { state: 'invalid', reason: `${label} approval was completed by ${nameOf(signer)}, an app or automation account; a person must sign it.`, decision: 'approved' };
  }
  if (policy.independentApprover && arr(ctx.authorIds).filter(Boolean).includes(signer.accountId)) {
    return { state: 'invalid', reason: `${label} approval was signed by ${nameOf(signer)}, who raised the ECO; an independent approver must sign it.`, decision: 'approved' };
  }
  if (policy.independentApprover && arr(ctx.editorIds).includes(signer.accountId)) {
    return { state: 'invalid', reason: `${label} approval was signed by ${nameOf(signer)}, who edited the content of this ECO; an independent approver must sign it.`, decision: 'approved' };
  }
  if (policy.assigneeMustSign) {
    const allowed = [str(a.assignee?.accountId), ...arr(ctx.departmentApproverIds).map(str)].filter(Boolean);
    if (allowed.length && !allowed.includes(signer.accountId)) {
      return {
        state: 'invalid',
        reason: `${label} approval was signed by ${nameOf(signer)}, who is not ${a.assignee ? `the assigned approver (${nameOf(a.assignee)})` : 'a configured approver'} for this department.`,
        decision: 'approved',
      };
    }
  }
  return { state: 'approved', reason: null, decision: 'approved' };
}
