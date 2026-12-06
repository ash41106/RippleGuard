/**
 * Change revision fingerprint: a stable hash of everything in an ECO profile that drives classification,
 * approval routing, risk and disposition. Approvals are bound to the fingerprint they were created for;
 * when the ECO is edited afterwards (new proposed part, FFF flags, safety flag...) the fingerprint changes
 * and earlier sign-offs no longer count. Editorial edits (wording, title, inventory counts) do not change it.
 */
import { normalizeProfile } from './extract.js';
import { canonicalJSON, sha256Hex } from './ledger.js';

/** Human labels for the fingerprinted fields (used in "what changed" messages). */
export const REVISION_FIELD_LABELS = Object.freeze({
  currentPart: 'Current part',
  proposedPart: 'Proposed part',
  additionalParts: 'Additional parts',
  changeType: 'Change type',
  form: 'Form affected',
  fit: 'Fit affected',
  function: 'Function affected',
  interchangeable: 'Interchangeable',
  safetyCritical: 'Safety-critical',
  regulated: 'Regulated product',
  regulatoryFrameworks: 'Regulatory frameworks',
  effectivity: 'Effectivity',
});

/** Short id used in approval labels (`rg-rev-<id>`). */
export const REVISION_ID_LENGTH = 12;

/**
 * The material content of a change, normalised so that equivalent profiles produce identical snapshots.
 * @param {object} profile EcoProfile (stored, inferred or partial)
 * @returns {object}
 */
export function changeSnapshot(profile) {
  const p = normalizeProfile(profile);
  return {
    currentPart: p.currentPart,
    proposedPart: p.proposedPart,
    additionalParts: [...p.additionalParts].filter((x) => x !== p.currentPart && x !== p.proposedPart).sort(),
    changeType: p.changeType,
    form: p.fff.form,
    fit: p.fff.fit,
    function: p.fff.function,
    interchangeable: p.interchangeable,
    safetyCritical: p.safetyCritical,
    regulated: p.regulated,
    regulatoryFrameworks: [...p.regulatoryFrameworks].sort(),
    effectivity: p.effectivity.type,
  };
}

/**
 * @param {object} profile
 * @returns {{ id: string, fingerprint: string, snapshot: object }} id = first REVISION_ID_LENGTH hex chars
 */
export function changeRevision(profile) {
  const snapshot = changeSnapshot(profile);
  const fingerprint = sha256Hex(canonicalJSON(snapshot));
  return { id: fingerprint.slice(0, REVISION_ID_LENGTH), fingerprint, snapshot };
}

const show = (v) => {
  if (v === null || v === undefined || v === '') return 'not set';
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'none';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v);
};

/**
 * Field-level differences between two snapshots (from = earlier, to = current).
 * @returns {Array<{ field: string, label: string, from: string, to: string }>}
 */
export function diffSnapshots(from, to) {
  const a = from && typeof from === 'object' ? from : {};
  const b = to && typeof to === 'object' ? to : {};
  const out = [];
  for (const field of Object.keys(REVISION_FIELD_LABELS)) {
    if (canonicalJSON(a[field] ?? null) === canonicalJSON(b[field] ?? null)) continue;
    out.push({ field, label: REVISION_FIELD_LABELS[field], from: show(a[field]), to: show(b[field]) });
  }
  return out;
}

/** One sentence describing a diff, e.g. "Proposed part BC-Y350 → ZZ-999; Safety-critical no → yes". */
export function describeChanges(changes, max = 4) {
  const list = Array.isArray(changes) ? changes : [];
  const text = list.slice(0, max).map((c) => `${c.label} ${c.from} → ${c.to}`).join('; ');
  return list.length > max ? `${text}; +${list.length - max} more` : text;
}
