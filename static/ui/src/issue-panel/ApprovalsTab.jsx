// Approvals & Gate tab (resolver contract v2, docs/ARCHITECTURE.md §5–6).
// Tolerates v1 data: approvals without `state` fall back to `done`, gates without
// `warnings` / `checks` / `changes` fall back to "Warning:"-prefixed reasons.
import { useId } from 'react';
import Icon from '../shared/components/Icon.jsx';
import { Avatar, Button, Card, Chip, EmptyState, ExtLink, Lozenge, Tooltip, cx, formatDate } from '../shared/components/ui.jsx';
import { PersonInline } from '../shared/components/domain.jsx';

/** state → icon, colour, lozenge. Every state has its own icon AND text, never colour alone. */
const STATE_META = {
  approved: { icon: 'checkCircle', color: 'var(--rg-success)', tone: 'success', label: 'Approved' },
  pending: { icon: 'clock', color: 'var(--rg-text-subtlest)', tone: 'neutral', label: 'Pending' },
  rejected: { icon: 'xCircle', color: 'var(--rg-danger)', tone: 'danger', label: 'Rejected' },
  invalid: { icon: 'alert', color: 'var(--rg-warning)', tone: 'warning', label: 'Not valid' },
  stale: { icon: 'history', color: 'var(--rg-text-subtlest)', tone: 'neutral', label: 'Stale' },
};
// Checklist items that never block the gate: shown as warnings when not ok.
const NON_BLOCKING_CHECKS = new Set(['conflicts', 'conflict', 'warnings']);

export const approvalState = (a) => (a?.state && STATE_META[a.state] ? a.state : a?.done ? 'approved' : 'pending');
/** Bound to the analysed revision and not superseded (v1 approvals count as current). */
export const isCurrentApproval = (a) => a?.current !== false && !a?.superseded && approvalState(a) !== 'stale';

/** Everything the panel needs to know about approvals for the analysed revision. */
export function summarizeApprovals(analysis, gate, approvals = []) {
  const required = (analysis?.departments || []).filter((d) => d.required);
  const current = approvals.filter(isCurrentApproval);
  const earlier = approvals.filter((a) => !isCurrentApproval(a));
  const approvedDepts = new Set(current.filter((a) => approvalState(a) === 'approved').map((a) => a.department));
  const approved = required.length ? required.filter((d) => approvedDepts.has(d.id)).length : current.filter((a) => approvalState(a) === 'approved').length;
  const total = required.length || current.length;
  const missing = required.filter((d) => !current.some((a) => a.department === d.id));
  const open = current.filter((a) => approvalState(a) !== 'approved');
  const changes = Array.isArray(gate?.changes) ? gate.changes : [];
  return { required, current, earlier, approved, total, missing, open, changes, attention: open.length + missing.length };
}

const pendingTone = (a) => (a.statusCategory === 'indeterminate' || /progress|review/i.test(a.status || '') ? 'info' : 'neutral');

function StateLozenge({ a }) {
  const st = approvalState(a);
  const m = STATE_META[st];
  if (st === 'pending') {
    return (
      <Lozenge tone={pendingTone(a)} icon="clock" title={`Pending: Jira status ${a.status || 'unknown'}`}>
        {a.status || 'Pending'}
      </Lozenge>
    );
  }
  if (st === 'stale') return <Lozenge icon="history">{a.superseded ? 'Superseded' : 'Stale'}</Lozenge>;
  return (
    <Lozenge tone={m.tone} icon={m.icon} bold={st === 'approved' || st === 'rejected'}>
      {m.label}
    </Lozenge>
  );
}

function ApprovalRow({ a }) {
  const st = approvalState(a);
  const m = STATE_META[st];
  const signed = (st === 'approved' || st === 'rejected' || st === 'invalid' || (st === 'stale' && a.signedBy)) && a.signedBy;
  const showReason = a.stateReason && st !== 'approved' && st !== 'pending';
  return (
    <li className={cx('rg-approval', `rg-approval--${st}`)}>
      <span className="rg-approval-icon" aria-hidden>
        <Icon name={m.icon} size={18} color={m.color} />
      </span>
      <div className="rg-approval-main">
        <div className="rg-approval-top">
          <ExtLink href={a.url || `/browse/${a.key}`} className="rg-strong">
            {a.key}
          </ExtLink>
          <span className="rg-approval-dept">{a.departmentLabel || a.department}</span>
          {a.linked ? (
            <Tooltip content="No sub-task type in this project: a linked task is used instead." focusable>
              <Lozenge icon="link">linked task</Lozenge>
            </Tooltip>
          ) : null}
        </div>
        <div className="rg-approval-meta">
          <span className="rg-row" style={{ gap: 4, minWidth: 0 }}>
            <span className="rg-sr-only">Assignee:</span>
            <PersonInline person={a.assignee} />
          </span>
          {signed ? (
            <span className="rg-row" style={{ gap: 4, minWidth: 0 }}>
              <Icon name="edit" size={12} />
              <span className="rg-break">
                Signed by <b>{a.signedBy.displayName || 'unknown'}</b>
                {a.signedBy.accountType && a.signedBy.accountType !== 'atlassian' ? ` (${a.signedBy.accountType} account)` : ''}
                {a.signedAt ? ` · ${formatDate(a.signedAt, true)}` : ''}
              </span>
            </span>
          ) : null}
          {a.resolution && st !== 'pending' ? <span>Resolution: {a.resolution}</span> : null}
          {st === 'stale' && a.revision ? <span className="rg-mono">rev {String(a.revision).slice(0, 7)}</span> : null}
        </div>
        {showReason ? (
          <div className="rg-approval-reason" style={st === 'stale' ? { color: 'var(--rg-text-subtle)' } : undefined}>
            <Icon name={st === 'invalid' ? 'alert' : st === 'rejected' ? 'xCircle' : 'info'} size={12} color={m.color} />
            <span>
              {st === 'invalid' ? <b>Not valid: </b> : st === 'rejected' ? <b>Rejected: </b> : null}
              {a.stateReason}
            </span>
          </div>
        ) : null}
      </div>
      <div className="rg-approval-side">
        <StateLozenge a={a} />
      </div>
    </li>
  );
}

function ChangesBlock({ changes, busy, onRerun }) {
  const id = useId();
  return (
    <section className="rg-changes" aria-labelledby={id}>
      <h4 className="rg-changes-title" id={id}>
        <Icon name="edit" size={16} color="var(--rg-warning)" />
        This ECO changed after it was analysed
      </h4>
      <p className="rg-small" style={{ marginTop: 4 }}>
        The release gate stays closed: the risk, routing and sign-offs no longer match the change. Re-run the analysis, then create approvals for the new revision.
      </p>
      <ul className="rg-changes-list" aria-label="Changed fields">
        {changes.map((c, i) => (
          <li key={c.field || c.label || i}>
            <span className="rg-strong">{c.label || c.field}:</span>
            <del>
              <span className="rg-sr-only">was </span>
              {c.from ?? 'not set'}
            </del>
            <span aria-hidden>→</span>
            <ins>
              <span className="rg-sr-only">now </span>
              {c.to ?? 'not set'}
            </ins>
          </li>
        ))}
      </ul>
      <Button variant="primary" icon="refresh" loading={busy === 'analyze'} disabled={!!busy && busy !== 'analyze'} onClick={onRerun}>
        Re-run analysis
      </Button>
    </section>
  );
}

function GateChecklist({ checks }) {
  return (
    <div className="rg-gate-section">
      <div className="rg-section-title">Gate checklist</div>
      <ul className="rg-checks">
        {checks.map((c, i) => {
          const level = c.ok ? 'ok' : c.blocking === false || (c.blocking == null && NON_BLOCKING_CHECKS.has(c.id)) ? 'warn' : 'fail';
          const icon = level === 'ok' ? 'checkCircle' : level === 'warn' ? 'alert' : 'xCircle';
          const color = level === 'ok' ? 'var(--rg-success)' : level === 'warn' ? 'var(--rg-warning)' : 'var(--rg-danger)';
          return (
            <li key={c.id || i}>
              <Icon name={icon} size={16} color={color} />
              <span style={{ minWidth: 0 }}>
                <span className="rg-sr-only">{level === 'ok' ? 'Passed: ' : level === 'warn' ? 'Warning: ' : 'Failed: '}</span>
                <span className="rg-strong">{c.label}</span>
                {c.detail ? <span className="rg-check-detail">{c.detail}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function ApprovalsTab({ analysis, approvals = [], gate, busy, onCreate, onRerun, config = {}, viewer }) {
  const s = summarizeApprovals(analysis, gate, approvals);
  const depts = analysis.departments || [];
  const required = s.required;
  const optional = depts.filter((d) => !d.required);
  const ready = gate?.state === 'ready';
  const reasons = gate?.reasons || [];
  // v1 embedded warnings as "Warning…" reasons; v2 has a separate list.
  const blocking = reasons.filter((r) => !/^warning/i.test(r));
  const warnings = [...(gate?.warnings || []), ...reasons.filter((r) => /^warning/i.test(r)).map((r) => r.replace(/^warning( only)?:\s*/i, ''))];
  const checks = Array.isArray(gate?.checks) ? gate.checks : [];
  const statuses = config.gatedStatuses?.length ? config.gatedStatuses : ['Ready for Production', 'Released', 'Done'];
  const revision = gate?.revision || (analysis.revision ? { id: analysis.revision.id, number: analysis.revision.number } : null);
  const revLabel = revision?.number != null ? `revision ${revision.number}` : 'this revision';
  const changed = s.changes.length > 0;
  const policy = config.approvalPolicy || {};
  const pct = s.total ? Math.round((s.approved / s.total) * 100) : 0;
  const createDisabled = changed || (!!busy && busy !== 'approvals');
  const createTitle = changed ? 'Re-run the analysis first: the ECO changed after it was analysed' : undefined;

  return (
    <div className="rg-stack-16">
      <Card accent={ready ? 'success' : 'danger'}>
        <div className="rg-gate-head">
          <span className="rg-gate-icon" style={{ background: ready ? 'var(--rg-success-bg)' : 'var(--rg-danger-bg)' }} aria-hidden>
            <Icon name={ready ? 'unlock' : 'lock'} size={20} color={ready ? 'var(--rg-success)' : 'var(--rg-danger)'} />
          </span>
          <div className="rg-gate-body">
            <div className="rg-gate-title">
              <h3>{ready ? 'Release gate open' : 'Release gate blocked'}</h3>
              {revision?.number != null ? (
                <Tooltip content={`Approvals are bound to the analysed revision of the ECO${revision.id ? ` (${revision.id})` : ''}. Editing parts, form / fit / function, safety or regulation creates a new revision.`} focusable>
                  <Chip outline>
                    <Icon name="layers" size={12} /> Revision {revision.number}
                  </Chip>
                </Tooltip>
              ) : null}
            </div>
            <p className="rg-small rg-subtle" style={{ marginTop: 2 }}>
              {ready ? 'Every required department has approved. This ECO can move to ' : 'The RippleGuard workflow validator stops transitions to '}
              {statuses.map((st, i) => (
                <span key={st}>
                  {i ? ', ' : ''}
                  <b>{st}</b>
                </span>
              ))}
              {config.gateDoneCategory ? ' or any other Done-category status' : ''}
              {ready ? '.' : ' until every item below is resolved.'}
            </p>
            {changed ? <ChangesBlock changes={s.changes} busy={busy} onRerun={onRerun} /> : null}
            {blocking.length ? (
              <ul className="rg-reasons" aria-label="Blocking reasons">
                {blocking.map((r, i) => (
                  <li key={`${i}:${r}`}>
                    <Icon name="xCircle" size={14} color="var(--rg-danger)" />
                    <span>
                      <span className="rg-sr-only">Blocking: </span>
                      {r}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {warnings.length ? (
              <ul className="rg-reasons" aria-label="Warnings (do not block release)">
                {warnings.map((w, i) => (
                  <li key={`${i}:${w}`}>
                    <Icon name="alert" size={14} color="var(--rg-warning)" />
                    <span>
                      <span className="rg-strong">Warning: </span>
                      {w}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
        {checks.length ? <GateChecklist checks={checks} /> : null}
      </Card>

      <Card
        title="Approval sub-tasks"
        icon="approvals"
        subtitle={
          s.current.length || s.earlier.length
            ? `${s.approved} of ${s.total} required department${s.total === 1 ? '' : 's'} approved${revision?.number != null ? ` (revision ${revision.number})` : ''}`
            : 'Not created yet'
        }
        actions={
          s.total && (s.current.length || s.earlier.length) ? (
            <div
              className="rg-progress"
              style={{ width: 120 }}
              role="progressbar"
              aria-label={`${s.approved} of ${s.total} required departments approved`}
              aria-valuenow={s.approved}
              aria-valuemin={0}
              aria-valuemax={s.total}
            >
              <span style={{ width: `${pct}%`, background: 'var(--rg-success-bold)' }} />
            </div>
          ) : null
        }
      >
        {viewer?.isAuthor && policy.independentApprover !== false ? (
          <p className="rg-note">
            <Icon name="info" size={14} color="var(--rg-info)" />
            <span>You raised this ECO, so a sign-off by you on its approvals would not count. An independent approver has to complete them.</span>
          </p>
        ) : null}

        {s.current.length ? (
          <ul className="rg-list rg-approvals" aria-label={`Approvals for ${revLabel}`}>
            {s.current.map((a) => (
              <ApprovalRow key={a.key} a={a} />
            ))}
          </ul>
        ) : null}

        {!s.current.length && !s.earlier.length ? (
          <EmptyState
            compact
            icon="users"
            title="No approval sub-tasks yet"
            description={`RippleGuard will create ${required.length} sub-task${required.length === 1 ? '' : 's'}, one per required department, assigned to the approvers below.`}
            actions={
              <Button variant="primary" icon="users" loading={busy === 'approvals'} disabled={createDisabled} title={createTitle} onClick={onCreate}>
                Create approvals
              </Button>
            }
          />
        ) : s.missing.length ? (
          <div className="rg-missing" role="group" aria-label="Missing approvals">
            <span className="rg-strong" style={{ fontSize: 13 }}>
              {s.current.length
                ? `${s.missing.length} required department${s.missing.length === 1 ? ' has' : 's have'} no approval for ${revLabel}`
                : `No approvals for ${revLabel} yet: earlier sign-offs no longer count`}
            </span>
            <div className="rg-row-wrap" style={{ gap: 6 }}>
              {s.missing.map((d) => (
                <Chip key={d.id} outline>
                  {d.label}
                  {d.approver ? <span className="rg-muted">· {d.approver.displayName}</span> : null}
                </Chip>
              ))}
            </div>
            <Button variant="primary" icon="users" loading={busy === 'approvals'} disabled={createDisabled} title={createTitle} onClick={onCreate}>
              Create approvals for {revLabel}
            </Button>
            {changed ? <span className="rg-help">Re-run the analysis first: the ECO changed after it was analysed.</span> : null}
          </div>
        ) : null}

        {s.earlier.length ? (
          <details className="rg-details rg-earlier">
            <summary>
              <Icon name="chevronRight" size={14} className="rg-caret" />
              <Icon name="history" size={14} />
              Earlier revisions ({s.earlier.length})
            </summary>
            <p className="rg-help" style={{ margin: '6px 0 0' }}>
              Given for an earlier revision of the ECO or superseded. Kept for the audit trail; they don't count towards the gate.
            </p>
            <ul className="rg-list rg-approvals" aria-label="Approvals from earlier revisions">
              {s.earlier.map((a) => (
                <ApprovalRow key={a.key} a={a} />
              ))}
            </ul>
          </details>
        ) : null}
      </Card>

      <Card title="Departments" icon="users" subtitle={`${required.length} required · ${optional.length} optional`}>
        <ul className="rg-list">
          {[...required, ...optional].map((d) => (
            <li key={d.id} style={{ alignItems: 'flex-start' }}>
              <Avatar name={d.approver?.displayName} size={32} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="rg-row-wrap" style={{ gap: 6 }}>
                  <span className="rg-strong">{d.label}</span>
                  <Lozenge tone={d.required ? 'danger' : 'neutral'}>{d.required ? 'required' : 'optional'}</Lozenge>
                </div>
                <div className="rg-small rg-subtle" style={{ marginTop: 2 }}>{d.reason}</div>
                <div className="rg-small rg-muted" style={{ marginTop: 2 }}>
                  {d.approver ? (
                    <>
                      Approver <b className="rg-subtle">{d.approver.displayName}</b>
                      {d.approver.source ? ` · via ${String(d.approver.source).replace(/-/g, ' ')}` : ''}
                    </>
                  ) : (
                    'No approver configured: set one in RippleGuard settings'
                  )}
                </div>
              </div>
              <Tooltip content="Typical lead time for this department">
                <Chip outline className="rg-lead" style={{ flex: 'none' }}>
                  <Icon name="clock" size={12} />
                  <span className="rg-sr-only">Typical lead time </span>
                  {d.leadDays}d
                </Chip>
              </Tooltip>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
