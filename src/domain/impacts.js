/**
 * Defensive accessors over the Impacts shape (docs/ARCHITECTURE.md section 3).
 */
import { SAFETY_SIGNALS } from './extract.js';
import { arr, obj, str } from './util.js';

const DOC_KINDS = ['sop', 'work-instruction', 'bom', 'test-procedure', 'spec', 'drawing', 'other'];

/**
 * Normalise an Impacts object so every list exists and every item has the expected fields.
 * @param {object} impacts
 * @returns {{documents:any[], tickets:any[], conflicts:any[], people:any[], assemblies:any[]}}
 */
export function normalizeImpacts(impacts) {
  const i = obj(impacts);
  const documents = arr(i.documents)
    .filter((d) => d && typeof d === 'object')
    .map((d) => ({
      ...d,
      id: str(d.id),
      title: str(d.title) || `Document ${str(d.id)}`.trim(),
      docKind: DOC_KINDS.includes(d.docKind) ? d.docKind : 'other',
      matches: arr(d.matches).filter((m) => m && typeof m === 'object'),
      safetySignals: arr(d.safetySignals).map(str).filter(Boolean),
      depth: Number(d.depth) === 2 ? 2 : 1,
    }));
  const tickets = arr(i.tickets)
    .filter((t) => t && typeof t === 'object')
    .map((t) => ({
      ...t,
      key: str(t.key),
      summary: str(t.summary),
      status: str(t.status),
      statusCategory: ['new', 'indeterminate', 'done'].includes(t.statusCategory) ? t.statusCategory : 'new',
      kind: ['supplier-order', 'jsm-request', 'work-item'].includes(t.kind) ? t.kind : 'work-item',
      matches: arr(t.matches).filter((m) => m && typeof m === 'object'),
    }));
  const conflicts = arr(i.conflicts)
    .filter((c) => c && typeof c === 'object' && str(c.key))
    .map((c) => ({ ...c, key: str(c.key), summary: str(c.summary), status: str(c.status), sharedParts: arr(c.sharedParts).map(str).filter(Boolean) }));
  const people = arr(i.people)
    .filter((p) => p && typeof p === 'object' && str(p.accountId))
    .map((p) => ({ ...p, accountId: str(p.accountId), displayName: str(p.displayName) || str(p.accountId), roles: arr(p.roles).map(str) }));
  const assemblies = arr(i.assemblies).filter((a) => a && typeof a === 'object' && str(a.part));
  return { documents, tickets, conflicts, people, assemblies };
}

/** Open (not done) tickets. */
export const openTickets = (impacts) => impacts.tickets.filter((t) => t.statusCategory !== 'done');

/** Open supplier orders. */
export const openSupplierTickets = (impacts) => openTickets(impacts).filter((t) => t.kind === 'supplier-order');

/** SOPs and work instructions (process documents). */
export const processDocs = (impacts) => impacts.documents.filter((d) => d.docKind === 'sop' || d.docKind === 'work-instruction');

/** Distinct safety signals across all affected documents: canonical SAFETY_SIGNALS order, unknown signals after. */
export function allDocSignals(impacts) {
  const seen = new Set();
  for (const d of impacts.documents) for (const s of d.safetySignals) seen.add(s);
  const known = SAFETY_SIGNALS.filter((s) => seen.has(s));
  const other = [...seen].filter((s) => !SAFETY_SIGNALS.includes(s)).sort();
  return [...known, ...other];
}

/**
 * Quantity on an open ticket: explicit qty/quantity field, or "qty 5,000" / "5000 pcs" in the summary.
 * @returns {number|null}
 */
export function ticketQty(t) {
  const direct = Number(t?.qty ?? t?.quantity);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const s = str(t?.summary);
  const m = /\b(?:qty|quantity)\s*[:=]?\s*(\d[\d,]*)/i.exec(s) || /\b(\d[\d,]*)\s*(?:pcs|pieces|units|ea)\b/i.exec(s);
  if (m) {
    const n = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}
