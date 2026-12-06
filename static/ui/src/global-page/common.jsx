import { Lozenge, formatDate } from '../shared/components/ui.jsx';

export function PageHead({ title, description, actions }) {
  return (
    <div className="rg-page-head">
      <div style={{ flex: 1, minWidth: 0 }}>
        <h1>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="rg-row-wrap">{actions}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ holds (ARCHITECTURE §6a) */

/** Only active holds count as "on hold". `active` missing = legacy record = active. */
export const isActiveHold = (h) => !!h && h.active !== false && !h.inactiveReason;

const INACTIVE_META = {
  released: { label: 'Released', icon: 'rocket', tone: 'success', text: 'ECO released' },
  deleted: { label: 'ECO deleted', icon: 'trash', tone: 'neutral', text: 'ECO deleted' },
  removed: { label: 'Part removed', icon: 'x', tone: 'neutral', text: 'Part removed from the ECO' },
  'part-removed': { label: 'Part removed', icon: 'x', tone: 'neutral', text: 'Part removed from the ECO' },
};

export function inactiveMeta(h) {
  return INACTIVE_META[h?.inactiveReason] || { label: 'Inactive', icon: 'info', tone: 'neutral', text: 'No longer active' };
}

/** When the hold stopped being active, best effort across record versions. */
export const inactiveAt = (h) => h?.releasedAt || h?.deletedAt || h?.inactiveAt || h?.updatedAt || null;

export function HoldStateLozenge({ hold }) {
  if (isActiveHold(hold)) {
    return (
      <Lozenge tone="danger" bold icon="lock">
        On hold
      </Lozenge>
    );
  }
  const m = inactiveMeta(hold);
  return (
    <Lozenge tone={m.tone} icon={m.icon}>
      {m.label}
    </Lozenge>
  );
}

/** "Released 3 Dec 2026" style line. */
export function inactiveLine(h) {
  const m = inactiveMeta(h);
  const at = inactiveAt(h);
  return at ? `${m.text} ${formatDate(at)}` : m.text;
}
