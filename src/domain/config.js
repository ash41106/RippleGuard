/**
 * RippleGuard configuration defaults and merge logic (pure).
 * Contract: docs/ARCHITECTURE.md section 3 "Config".
 */
import { isPlainObject, str } from './util.js';

/** Frameworks RippleGuard knows how to map clauses for. */
export const KNOWN_FRAMEWORKS = Object.freeze(['ISO9001', 'ISO13485', 'QMSR', 'AS9100', 'IATF16949']);

/** Canonical department ids in display order. */
export const DEPARTMENT_IDS = Object.freeze([
  'engineering',
  'quality',
  'procurement',
  'safety',
  'manufacturing',
  'regulatory',
  'documentControl',
]);

/**
 * Status / resolution names that mean "this approval was refused", matched case-insensitively.
 * A done-category approval whose status or resolution matches is a rejection, not a sign-off.
 */
export const DEFAULT_REJECTION_PATTERN =
  "\\b(?:reject\\w*|declin\\w*|denied|deny|refus\\w*|won['’]?t\\s*(?:do|fix)|cancel+\\w*|abandon\\w*|invalid|duplicate|not\\s+approved|disapprov\\w*|fail\\w*|obsolete|withdrawn)\\b";

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** Default configuration, exactly as specified in the architecture contract. Deep-frozen: use mergeConfig() to get a mutable copy. */
export const DEFAULT_CONFIG = deepFreeze({
  partNumberPattern: '\\b(?:(?=[A-Z0-9./-]*?\\d\\d)[A-Z]{1,6}(?=\\d|[-.][A-Z0-9])[A-Z0-9]{0,24}(?:[-.][A-Z0-9]{1,12}){0,6}(?:/[A-Z0-9]{1,10})?|\\d{2,8}(?:-\\d{1,8}){2,5}|\\d{3,8}-\\d?[A-Z]{1,3}\\d?|\\d{1,2}[A-Z]{1,3}\\d{2,6}[A-Z]{0,3}(?:-\\d{1,3})?|\\d{7}\\.[A-Z]{2,4}|(?:AN|NAS|MS)\\d{1,5}(?:-\\d{1,3}[A-Z]?){1,2}|\\d-\\d{5,7}-\\d{1,2}|(?<=\\b(?:P\\/N|PN|[Pp]art(?:\\s*(?:no\\.?|number|#))?|[Ii]tem|REF|Cat(?:alog(?:ue)?)?\\.?(?:\\s*(?:no\\.?|number|#))?)\\s*[:#]?\\s*)\\d{4,9}(?:-\\d{1,6})?|(?<=\\b(?:replaced\\s+by|replaces?|replace[sd]?\\s+with|supersedes|superseded\\s+by|with|to|->|\\u2192)\\s+)(?:\\d{5}-\\d{1,6}|\\d{6,9}(?:-\\d{1,6})?))(?![A-Za-z0-9_]|[-.][A-Z0-9])',
  ecoDetection: {
    labels: ['eco', 'rippleguard'],
    issueTypeNames: ['ECO', 'Engineering Change', 'Change Order', 'ECR'],
    summaryPrefixes: ['ECO', 'ECR'],
  },
  autopilotLabel: 'rippleguard',
  gatedStatuses: ['Ready for Production', 'Released', 'Done', 'Closed', 'Implemented'],
  requireAnalysisBeforeRelease: true,
  departments: {
    engineering: { label: 'Design Engineering', approvers: [], leadDays: 2 },
    quality: { label: 'Quality', approvers: [], leadDays: 3 },
    procurement: { label: 'Procurement', approvers: [], leadDays: 5 },
    safety: { label: 'Safety', approvers: [], leadDays: 4 },
    manufacturing: { label: 'Manufacturing Engineering', approvers: [], leadDays: 3 },
    regulatory: { label: 'Regulatory Affairs', approvers: [], leadDays: 10 },
    documentControl: { label: 'Document Control', approvers: [], leadDays: 2 },
  },
  // Departments that must always sign for a change type, whatever the document search finds.
  requiredByChangeType: { design: [], material: [], supplier: [], process: [], documentation: [], labeling: [], software: [] },
  frameworks: ['ISO9001'],
  ai: { narratives: true, model: 'claude-haiku-4-5-20251001' },
  approvalLabel: 'rippleguard-approval',
  // Gate every transition into a status of the "Done" category, not only the named gatedStatuses.
  gateDoneCategory: true,
  // Who may sign an approval, and what counts as a rejection. See docs/ARCHITECTURE.md section 6.
  approvalPolicy: {
    independentApprover: true, // the ECO reporter / creator may not sign its approvals
    assigneeMustSign: true, // only the assignee (or a configured approver of the department) may sign
    requireHuman: true, // app / automation accounts cannot sign
    rejectionPattern: DEFAULT_REJECTION_PATTERN,
  },
});

function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (isPlainObject(v)) {
    const o = {};
    for (const k of Object.keys(v)) o[k] = clone(v[k]);
    return o;
  }
  return v;
}

/**
 * Deep-merge `override` over `base`. Plain objects merge recursively, arrays are replaced (never concatenated),
 * null/undefined in the override are ignored, and a value whose type contradicts the default is ignored.
 */
function deepMerge(base, override) {
  if (override === undefined || override === null) return clone(base);
  if (base === undefined) return clone(override);
  if (Array.isArray(base)) return Array.isArray(override) ? clone(override) : clone(base);
  if (isPlainObject(base)) {
    if (!isPlainObject(override)) return clone(base);
    const out = clone(base);
    for (const k of Object.keys(override)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      out[k] = deepMerge(base[k], override[k]);
    }
    return out;
  }
  // primitive default: accept only the same primitive type
  return typeof override === typeof base ? override : base;
}

function normaliseApprovers(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const a of list) {
    if (!a) continue;
    const accountId = typeof a === 'string' ? a : str(a.accountId);
    if (!accountId || seen.has(accountId)) continue;
    seen.add(accountId);
    const entry = { accountId, displayName: typeof a === 'string' ? a : str(a.displayName) || accountId };
    if (typeof a === 'object' && Number.isFinite(Number(a.openWorkload))) entry.openWorkload = Number(a.openWorkload);
    out.push(entry);
  }
  return out;
}

/**
 * Merge a partial (possibly stored, possibly hand-edited) config over DEFAULT_CONFIG.
 * Arrays replace defaults; invalid values fall back to defaults; departments are normalised.
 * @param {Partial<typeof DEFAULT_CONFIG>|null|undefined} partial
 * @returns {typeof DEFAULT_CONFIG} a fresh, mutable config object
 */
/** Heuristic ReDoS guard: too long, or a quantified group that itself contains a quantifier or an alternation. */
export function riskyRegex(src) {
  return src.length > 600 || /\((?:[^()\\]|\\.)*(?:[+*{]|\|)(?:[^()\\]|\\.)*\)\s*[+*{]/.test(src);
}

export function mergeConfig(partial) {
  const cfg = deepMerge(DEFAULT_CONFIG, isPlainObject(partial) ? partial : {});
  // part number regex must compile
  try {
    if (!str(cfg.partNumberPattern).trim()) throw new Error('empty');
    new RegExp(cfg.partNumberPattern, 'g');
    if (cfg.partNumberPattern !== DEFAULT_CONFIG.partNumberPattern && riskyRegex(cfg.partNumberPattern)) throw new Error('risky');
  } catch {
    cfg.partNumberPattern = DEFAULT_CONFIG.partNumberPattern;
  }
  // departments: every entry gets label, approvers[], leadDays
  const depts = {};
  for (const [id, d] of Object.entries(cfg.departments || {})) {
    if (!isPlainObject(d)) continue;
    const lead = Number(d.leadDays);
    depts[id] = {
      ...d,
      label: str(d.label) || id,
      approvers: normaliseApprovers(d.approvers),
      leadDays: Number.isFinite(lead) && lead >= 0 ? lead : 3,
    };
  }
  cfg.departments = depts;
  for (const type of Object.keys(DEFAULT_CONFIG.requiredByChangeType)) {
    cfg.requiredByChangeType[type] = [...new Set((cfg.requiredByChangeType[type] || []).filter((id) => depts[id]))];
  }
  cfg.frameworks = (Array.isArray(cfg.frameworks) ? cfg.frameworks : [])
    .map((f) => normaliseFramework(f))
    .filter((f, i, a) => f && a.indexOf(f) === i);
  for (const k of ['gatedStatuses']) cfg[k] = cfg[k].filter((x) => typeof x === 'string' && x.trim());
  // rejection pattern must compile (case-insensitive); otherwise fall back to the default
  try {
    if (!str(cfg.approvalPolicy.rejectionPattern).trim()) throw new Error('empty');
    new RegExp(cfg.approvalPolicy.rejectionPattern, 'i');
    if (cfg.approvalPolicy.rejectionPattern !== DEFAULT_REJECTION_PATTERN && riskyRegex(cfg.approvalPolicy.rejectionPattern)) throw new Error('risky');
  } catch {
    cfg.approvalPolicy.rejectionPattern = DEFAULT_REJECTION_PATTERN;
  }
  return cfg;
}

/**
 * Normalise a framework name such as "ISO 13485", "iso-9001", "IATF 16949", "21 CFR 820" to its id.
 * @param {unknown} f
 * @returns {string|null}
 */
export function normaliseFramework(f) {
  const s = str(f).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!s) return null;
  if (s.includes('13485')) return 'ISO13485';
  if (s.includes('9001')) return 'ISO9001';
  if (s.includes('QMSR') || s.includes('CFR820') || s === 'FDA') return 'QMSR';
  if (s.includes('9100') || s.includes('AS9102')) return 'AS9100';
  if (s.includes('16949') || s === 'IATF') return 'IATF16949';
  return null;
}

/**
 * Normalise a part number for use in KVS keys: upper case, non-alphanumerics mapped to "_".
 * @param {unknown} part
 * @returns {string}
 */
export function normalizePart(part) {
  return str(part).trim().toUpperCase().replace(/[^A-Z0-9]/g, '_');
}
