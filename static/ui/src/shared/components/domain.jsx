// RippleGuard-specific presentational components shared by the issue panel and the global page.
import Icon from './Icon.jsx';
import { Avatar, Card, Chip, ExtLink, Lozenge, Tooltip, formatDate, cx } from './ui.jsx';
import { bandColor } from './viz.jsx';

/* ───────────── Logo ───────────── */
export function LogoMark({ size = 28, animated = true }) {
  return (
    <svg className="rg-logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <linearGradient id="rg-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1D7AFC" />
          <stop offset="1" stopColor="#0C66E4" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="32" height="32" rx="8" fill="url(#rg-logo-g)" />
      {animated ? (
        <>
          <circle className="rg-logo-wave" cx="16" cy="16" r="12" fill="none" stroke="#fff" strokeWidth="1.5" />
          <circle className="rg-logo-wave" cx="16" cy="16" r="12" fill="none" stroke="#fff" strokeWidth="1.5" />
        </>
      ) : null}
      <circle cx="16" cy="16" r="9" fill="none" stroke="#fff" strokeOpacity=".45" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="4.5" fill="#4BCE97" stroke="#fff" strokeWidth="1.5" />
      <circle cx="24.5" cy="9" r="2" fill="#F87168" stroke="#fff" strokeWidth="1" />
    </svg>
  );
}
export function Logo({ size = 28, sub }) {
  return (
    <span className="rg-logo">
      <LogoMark size={size} />
      <span>
        RippleGuard
        {sub ? <span className="rg-muted rg-small" style={{ display: 'block', fontWeight: 500 }}>{sub}</span> : null}
      </span>
    </span>
  );
}

/* ───────────── Gate / risk badges ───────────── */
export function GateBadge({ state, size }) {
  if (state === 'ready') return <Lozenge tone="success" bold size={size} icon="unlock">Ready</Lozenge>;
  if (state === 'blocked') return <Lozenge tone="danger" bold size={size} icon="lock">Blocked</Lozenge>;
  return <Lozenge tone="neutral" size={size}>Not analyzed</Lozenge>;
}
const BAND_TONE = { low: 'success', medium: 'warning', high: 'warning', critical: 'danger' };
export function RiskBadge({ score, band }) {
  if (score == null) return <span className="rg-muted">—</span>;
  return (
    <span className="rg-row" style={{ gap: 6 }}>
      <span style={{ width: 8, height: 8, borderRadius: 2, background: bandColor(band) }} aria-hidden />
      <b style={{ fontVariantNumeric: 'tabular-nums' }}>{score}</b>
      <Lozenge tone={BAND_TONE[band] || 'neutral'}>{band}</Lozenge>
    </span>
  );
}

/* ───────────── Node types (graph + lists) ───────────── */
export const NODE_TYPES = {
  eco: { label: 'ECO', color: '#22A06B', icon: 'radar' },
  part: { label: 'Parts', color: '#8590A2', icon: 'part' },
  document: { label: 'Documents', color: '#C9372C', icon: 'doc' },
  ticket: { label: 'Open tickets', color: '#E2B203', icon: 'ticket' },
  approver: { label: 'Approvers', color: '#1D7AFC', icon: 'user' },
  conflict: { label: 'Conflicting ECOs', color: '#8270DB', icon: 'conflict' },
};
export const COLOR_HEX = { red: '#C9372C', yellow: '#E2B203', blue: '#1D7AFC', purple: '#8270DB', gray: '#8590A2', green: '#22A06B' };

export const DOC_KIND_LABEL = { sop: 'SOP', 'work-instruction': 'Work instruction', bom: 'BOM', 'test-procedure': 'Test procedure', spec: 'Specification', drawing: 'Drawing', other: 'Document' };

/* ───────────── Risk factors ───────────── */
export function FactorBars({ factors = [], total }) {
  const max = Math.max(20, ...factors.map((f) => f.points || 0));
  const sorted = [...factors].sort((a, b) => (b.points || 0) - (a.points || 0));
  if (!sorted.length) return <p className="rg-muted">No risk factors were triggered.</p>;
  return (
    <div role="list" aria-label="Risk factors">
      {sorted.map((f, i) => {
        const pts = f.points || 0;
        const color = pts >= 15 ? '#C9372C' : pts >= 8 ? '#F38A3F' : pts > 0 ? '#E2B203' : '#22A06B';
        return (
          <div className="rg-factor" role="listitem" key={f.id || f.label}>
            <span className="rg-factor-label">{f.label}</span>
            <span className="rg-factor-points" style={{ color: pts < 0 ? 'var(--rg-success)' : undefined }}>
              {pts > 0 ? '+' : ''}
              {pts} pts
            </span>
            <div className="rg-factor-bar" aria-hidden>
              <span style={{ width: `${(Math.abs(pts) / max) * 100}%`, background: color, animationDelay: `${i * 60}ms` }} />
            </div>
            {f.detail ? <span className="rg-factor-detail">{f.detail}</span> : null}
          </div>
        );
      })}
      {total != null ? (
        <div className="rg-row" style={{ justifyContent: 'space-between', paddingTop: 10, borderTop: '2px solid var(--rg-border)', marginTop: 4 }}>
          <span className="rg-strong">Total (clamped 0–100)</span>
          <span className="rg-strong" style={{ fontVariantNumeric: 'tabular-nums' }}>{total}</span>
        </div>
      ) : null}
    </div>
  );
}
/** Stacked bar showing how each factor contributes to the score. */
export function FactorStack({ factors = [] }) {
  const palette = ['#C9372C', '#F38A3F', '#E2B203', '#8270DB', '#1D7AFC', '#0B7A8A', '#AE4787', '#8590A2'];
  const pos = factors.filter((f) => f.points > 0).sort((a, b) => b.points - a.points);
  return (
    <div>
      <div className="rg-stacked" role="img" aria-label={`Score composition: ${pos.map((f) => `${f.label} ${f.points}`).join(', ')}`}>
        {pos.map((f, i) => (
          <span key={f.id || f.label} title={`${f.label}: +${f.points}`} style={{ width: `${f.points}%`, background: palette[i % palette.length], animationDelay: `${i * 70}ms` }} />
        ))}
      </div>
      <div className="rg-row-wrap" style={{ marginTop: 8, gap: '4px 12px' }}>
        {pos.map((f, i) => (
          <span key={f.id || f.label} className="rg-small rg-subtle rg-row" style={{ gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 2, background: palette[i % palette.length] }} aria-hidden />
            {f.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Change class ───────────── */
const REQUAL_HELP = {
  FAI: 'First Article Inspection: measure and verify the first parts built to the new spec.',
  PPAP: 'Production Part Approval Process (IATF 16949): supplier resubmits evidence.',
  Validation: 'Design validation under ISO 13485 / QMSR before release.',
};
export function ClassCard({ classification }) {
  if (!classification) return null;
  const major = classification.changeClass === 'I';
  return (
    <Card
      title="Change class"
      icon="layers"
      accent={major ? 'danger' : 'success'}
      actions={<Lozenge tone={major ? 'danger' : 'success'} bold size="lg">Class {classification.changeClass}</Lozenge>}
    >
      <p className="rg-small rg-subtle" style={{ marginBottom: 8 }}>
        {major ? 'Major change: affects form, fit, function, safety or interchangeability. Full approval and requalification required.' : 'Minor change: no form, fit or function impact. Streamlined approval.'}
        {classification.category ? <> Category: <b>{classification.category}</b>.</> : null}
      </p>
      {classification.rationale?.length ? (
        <ul style={{ margin: '0 0 12px', paddingLeft: 18, fontSize: 13, lineHeight: '20px' }}>
          {classification.rationale.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
      <div className="rg-section-title" style={{ marginBottom: 6 }}>Requalification</div>
      <div className="rg-row-wrap">
        {classification.requalification?.length ? (
          classification.requalification.map((q) => (
            <Tooltip key={q} content={REQUAL_HELP[q]}>
              <Chip color={q === 'PPAP' ? '#8270DB' : q === 'FAI' ? '#1D7AFC' : '#22A06B'} outline>
                {q}
              </Chip>
            </Tooltip>
          ))
        ) : (
          <span className="rg-muted rg-small">None required</span>
        )}
      </div>
    </Card>
  );
}

/* ───────────── Delay timeline ───────────── */
export function DelayTimeline({ delay }) {
  if (!delay) return null;
  const crit = delay.criticalPath || [];
  const par = delay.parallel || [];
  const total = Math.max(delay.days || 0, crit.reduce((s, c) => s + (c.days || 0), 0), 1);
  let offset = 0;
  const ticks = [0, Math.round(total / 4), Math.round(total / 2), Math.round((3 * total) / 4), total];
  return (
    <div className="rg-col" style={{ gap: 12 }}>
      <div className="rg-section-title" style={{ margin: 0 }}>Critical path</div>
      <div className="rg-timeline-steps">
        {crit.map((s, i) => {
          const left = (offset / total) * 100;
          const width = ((s.days || 0) / total) * 100;
          offset += s.days || 0;
          return (
            <div className="rg-step" key={s.step + i}>
              <span className="rg-small" style={{ minWidth: 0 }}>{s.step}</span>
              <div className="rg-step-track">
                <div className="rg-step-bar rg-step-bar--critical" style={{ left: `${left}%`, width: `${width}%`, animationDelay: `${i * 180}ms` }}>
                  {s.days}d
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="rg-axis" aria-hidden>
        <span />
        <div className="rg-axis-ticks">
          {ticks.map((t, i) => (
            <span key={i}>{t}d</span>
          ))}
        </div>
      </div>
      {par.length ? (
        <>
          <div className="rg-section-title" style={{ margin: '4px 0 0' }}>In parallel (not on the critical path)</div>
          <div className="rg-timeline-steps">
            {par.map((s, i) => (
              <div className="rg-step" key={s.step + i}>
                <span className="rg-small rg-subtle">{s.step}</span>
                <div className="rg-step-track">
                  <div className="rg-step-bar rg-step-bar--parallel" style={{ left: 0, width: `${((s.days || 0) / total) * 100}%`, animationDelay: `${300 + i * 80}ms` }}>
                    {s.days}d
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/* ───────────── Disposition ───────────── */
export const REC_STYLE = {
  'use-as-is': { label: 'Use as is', tone: 'success' },
  'use-up': { label: 'Use up', tone: 'info' },
  rework: { label: 'Rework', tone: 'warning' },
  scrap: { label: 'Scrap', tone: 'danger' },
  'return-to-vendor': { label: 'Return to vendor', tone: 'discovery' },
};
export function RecommendationChip({ value }) {
  const s = REC_STYLE[value] || { label: value, tone: 'neutral' };
  return (
    <Lozenge tone={s.tone} className="rg-rec">
      {s.label}
    </Lozenge>
  );
}
export const LOCATION_LABEL = { stores: 'Stores', wip: 'Work in progress', 'finished-goods': 'Finished goods', supplier: 'At supplier / on order', field: 'In the field' };

/* ───────────── Ledger ───────────── */
const EVENT_META = {
  ECO_ANALYZED: { icon: 'radar', color: '#1D7AFC', label: 'Analyzed' },
  APPROVALS_CREATED: { icon: 'users', color: '#8270DB', label: 'Approvals created' },
  APPROVAL_COMPLETED: { icon: 'check', color: '#22A06B', label: 'Approval completed' },
  REDLINES_POSTED: { icon: 'edit', color: '#C9372C', label: 'Redlines posted' },
  GATE_BLOCKED: { icon: 'lock', color: '#C9372C', label: 'Gate blocked' },
  GATE_PASSED: { icon: 'unlock', color: '#22A06B', label: 'Gate passed' },
  REPORT_PUBLISHED: { icon: 'publish', color: '#0B7A8A', label: 'Report published' },
  PROFILE_UPDATED: { icon: 'edit', color: '#8590A2', label: 'Profile updated' },
  SIMULATION_CONVERTED: { icon: 'flask', color: '#8270DB', label: 'Simulation converted' },
};
export function VerificationBadge({ verification }) {
  if (!verification) return null;
  if (verification.valid) {
    return (
      <Lozenge tone="success" bold size="lg" icon="shieldCheck" title={verification.headHash ? `Head hash ${verification.headHash}` : undefined}>
        Chain intact ✓ ({verification.count} events)
      </Lozenge>
    );
  }
  return (
    <Lozenge tone="danger" bold size="lg" icon="alert">
      Tamper detected at #{verification.brokenAt}
    </Lozenge>
  );
}
export function LedgerTimeline({ events = [], verification, people = {} }) {
  if (!events.length) return <p className="rg-muted rg-small">No ledger events recorded yet. Every analysis, approval and gate decision is appended here as a hash-chained event.</p>;
  const broken = verification && !verification.valid ? verification.brokenAt : null;
  const sorted = [...events].sort((a, b) => b.seq - a.seq);
  return (
    <ol className="rg-ledger" aria-label="Audit ledger events, newest first">
      {sorted.map((e, i) => {
        const m = EVENT_META[e.type] || { icon: 'info', color: '#8590A2', label: e.type };
        const isBroken = broken != null && e.seq >= broken;
        return (
          <li key={e.seq} className={cx(isBroken && 'rg-ledger--broken')} style={{ animationDelay: `${Math.min(i, 10) * 40}ms` }}>
            <span className="rg-ledger-icon" style={{ borderColor: isBroken ? undefined : m.color }}>
              <Icon name={m.icon} size={14} color={isBroken ? 'var(--rg-danger)' : m.color} />
            </span>
            <div className="rg-ledger-body">
              <div className="rg-ledger-head">
                <span className="rg-ledger-type" style={{ color: m.color }}>{e.type}</span>
                <span className="rg-muted rg-small">#{e.seq}</span>
                <span className="rg-muted rg-small">{formatDate(e.ts, true)}</span>
                {isBroken && e.seq === broken ? <Lozenge tone="danger">hash mismatch</Lozenge> : null}
              </div>
              <div style={{ fontSize: 13, margin: '2px 0 4px' }}>{e.summary}</div>
              <div className="rg-row-wrap" style={{ gap: 6 }}>
                <Tooltip content={`hash ${e.hash}`}>
                  <span className="rg-ledger-hash" tabIndex={0}>
                    <Icon name="hash" size={10} /> {String(e.hash || '').slice(0, 10)}
                  </span>
                </Tooltip>
                <Tooltip content={`prev ${e.prevHash}`}>
                  <span className="rg-ledger-hash" tabIndex={0}>
                    ← {String(e.prevHash || '').slice(0, 10)}
                  </span>
                </Tooltip>
                {e.actorName || people[e.actorAccountId] ? <span className="rg-small rg-muted">by {e.actorName || people[e.actorAccountId]}</span> : null}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/* ───────────── Approver row ───────────── */
export function PersonInline({ person, fallback = 'Unassigned' }) {
  const name = person?.displayName;
  return (
    <span className="rg-row" style={{ gap: 6, minWidth: 0 }}>
      <Avatar name={name} size={22} />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} className={name ? undefined : 'rg-muted'}>
        {name || fallback}
      </span>
    </span>
  );
}

export function StatusDot({ status }) {
  const color = status === 'ok' ? '#22A06B' : status === 'warn' || status === 'empty' || status === 'skipped' ? '#E2B203' : status === 'error' ? '#C9372C' : '#8590A2';
  return <span className="rg-status-dot" style={{ background: color }} aria-hidden />;
}

export function ItemLink({ href, children }) {
  return (
    <ExtLink href={href} className="rg-strong">
      {children}
    </ExtLink>
  );
}
