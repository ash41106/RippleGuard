/**
 * Change revision fingerprint: a stable hash of everything in an ECO profile that drives classification,
 * approval routing, risk and disposition. Approvals are bound to the fingerprint they were created for;
 * when the ECO is edited afterwards (new proposed part, FFF flags, safety flag...) the fingerprint changes
 * and earlier sign-offs no longer count. Editorial edits (wording, title, inventory counts) do not change it.
 */
import { extractMaterials, extractSpecs, normalizeProfile } from './extract.js';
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
  specs: 'Ratings and dimensions',
  materials: 'Materials',
  effectivityValue: 'Effectivity point',
  statedParts: 'Parts named in the work item',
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
  const text = typeof profile?.specText === 'string' ? profile.specText : `${p.title}\n${p.description}`;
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
    specs: extractSpecs(text),
    materials: extractMaterials(text),
    effectivityValue: p.effectivity.value || null,
    // What the live text says, also when a saved profile decides what is analysed: editing either voids sign-offs.
    statedParts: Array.isArray(profile?.statedParts) ? profile.statedParts : statedPartsOf(p),
  };
}

/** Fields added after the first release; an earlier snapshot may lack them. */
const ADDED_FIELDS = ['specs', 'materials', 'effectivityValue', 'statedParts'];

/** "BC-X200 → BC-Y350" followed by the other parts, sorted. */
export function statedPartsOf(profile) {
  const main = [profile.currentPart, profile.proposedPart].filter(Boolean).join(' to ');
  return [main, ...[...(profile.additionalParts || [])].sort()].filter(Boolean);
}

/** Document numbers earlier versions wrongly read as affected parts. */
const FORMER_FALSE_PART = /^RCA-?\d+$/;

/**
 * The current revision, compared on the terms of an earlier one. Sign-offs given before an app update stay valid
 * when only RippleGuard's reading changed: fields the earlier snapshot didn't record are left out, and report
 * numbers it listed as parts are ignored. A real edit still gives a new revision.
 */
function inTermsOf(snapshot, earlier) {
  const s = { ...snapshot };
  for (const f of ADDED_FIELDS) if (!(f in earlier.snapshot)) delete s[f];
  const was = { ...earlier.snapshot, additionalParts: (earlier.snapshot.additionalParts || []).filter((x) => !FORMER_FALSE_PART.test(x)) };
  return canonicalJSON(s) === canonicalJSON(was) ? earlier : null;
}

/**
 * @param {object} profile
 * @param {{ id, fingerprint, snapshot }|null} [earlier] revision to compare with (the analysed one)
 * @returns {{ id: string, fingerprint: string, snapshot: object }} id = first REVISION_ID_LENGTH hex chars
 */
export function changeRevision(profile, earlier = null) {
  const snapshot = changeSnapshot(profile);
  if (earlier?.id && earlier.snapshot && inTermsOf(snapshot, earlier)) {
    return { id: earlier.id, fingerprint: earlier.fingerprint, snapshot: earlier.snapshot };
  }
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
    if (ADDED_FIELDS.includes(field) && !(field in a && field in b)) continue; // not recorded by earlier versions
    if (field === 'statedParts' && out.some((c) => /part/i.test(c.field))) continue; // already said
    if (canonicalJSON(a[field] ?? null) === canonicalJSON(b[field] ?? null)) continue;
    if (field === 'specs') {
      const gone = a.specs.filter((x) => !b.specs.includes(x));
      const fresh = b.specs.filter((x) => !a.specs.includes(x));
      const moved = !gone.length && !fresh.length;
      out.push({ field, label: REVISION_FIELD_LABELS[field], from: show(moved ? a.specs.slice(0, 6) : gone.slice(0, 6)), to: show(moved ? b.specs.slice(0, 6) : fresh.slice(0, 6)) });
      continue;
    }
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
