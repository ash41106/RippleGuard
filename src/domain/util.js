/**
 * Small, dependency-free helpers shared by the pure domain modules.
 * Nothing in here performs I/O.
 */

/** @param {unknown} v @returns {any[]} */
export const arr = (v) => (Array.isArray(v) ? v : []);

/** @param {unknown} v @returns {string} */
export const str = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
};

/** @param {unknown} v @returns {boolean} */
export const isPlainObject = (v) =>
  v !== null && typeof v === 'object' && !Array.isArray(v) && Object.prototype.toString.call(v) === '[object Object]';

/** @param {unknown} v @returns {Record<string, any>} */
export const obj = (v) => (isPlainObject(v) ? /** @type {any} */ (v) : {});

/** @param {unknown} v @param {number} [fallback] @returns {number} */
export const num = (v, fallback = 0) => {
  const n = typeof v === 'string' ? Number(v.replace(/,/g, '')) : Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** Unique values preserving first-seen order. */
export function uniq(values) {
  const seen = new Set();
  const out = [];
  for (const v of arr(values)) {
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/** Escape a string for a RegExp source. */
export const escapeRegExp = (s) => str(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Upper case, single spaces, no space around a separator: "spb  2240" -> "SPB 2240", "BC - X200" -> "BC-X200". */
export const tidyPart = (v) => str(v).trim().toUpperCase().replace(/\s+/g, ' ').replace(/ ?([._\-/#]) ?/g, '$1');

/** Regex source for a part. A space in it also matches "SPB2240" and "SPB-2240", which people write for the same part. */
export const partSource = (part) => escapeRegExp(part).replace(/ /g, '[\\s\\u00a0-]?');

/**
 * Escape text for XML / XHTML (Confluence storage format) element content and attribute values.
 * Also strips characters that are illegal in XML 1.0.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeXml(value) {
  return str(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Named entities common in engineering documents (tolerances, limits, units). amp is handled last. */
const NAMED_ENTITIES = {
  plusmn: '±', times: '×', divide: '÷', ge: '≥', le: '≤', ne: '≠', asymp: '≈', minus: '−',
  micro: 'µ', Omega: 'Ω', omega: 'ω', frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³',
  larr: '←', harr: '↔', uarr: '↑', darr: '↓', hellip: '…', middot: '·', bull: '•',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  copy: '©', reg: '®', trade: '™', ensp: ' ', emsp: ' ', thinsp: ' '
};

/** Decode the handful of entities that appear in Confluence storage format. */
export function decodeEntities(s) {
  return str(s)
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&rarr;/g, '→')
    .replace(/&deg;/g, '°')
    .replace(/&([a-z][a-z0-9]{1,7});/gi, (m, name) => NAMED_ENTITIES[name] ?? NAMED_ENTITIES[name.toLowerCase()] ?? m)
    .replace(/&#(\d{1,7});/g, (m, d) => safeFromCodePoint(Number(d), m))
    .replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => safeFromCodePoint(parseInt(h, 16), m))
    .replace(/&amp;/g, '&');
}

function safeFromCodePoint(cp, fallback) {
  try {
    return String.fromCodePoint(cp);
  } catch {
    return fallback;
  }
}

/**
 * Convert a fragment of Confluence storage-format XHTML to plain text.
 * Block-level boundaries become spaces/newlines, table cells are separated by " | ".
 * @param {string} html
 * @param {{ blockSeparator?: string }} [opts]
 */
export function storageToText(html, opts = {}) {
  const sep = opts.blockSeparator ?? '\n';
  let s = str(html);
  // CDATA content (code macros, plain-text bodies) is literal text: escape it so tag stripping cannot eat it.
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, inner) => escapeXml(inner));
  // Macro parameters are configuration, not visible text.
  s = s.replace(/<ac:parameter\b[^>]*>[\s\S]*?<\/ac:parameter>/gi, ' ');
  // block elements inside a table cell must not split the row
  s = s.replace(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (_, tag, attrs, inner) =>
    `<${tag}${attrs}>${inner.replace(/<\/(?:p|li|h[1-6]|div|ul|ol|blockquote|pre)\s*>/gi, ' ')}</${tag}>`);
  s = s.replace(/<\/(?:td|th)\s*>/gi, ' | ');
  s = s.replace(/<br\s*\/?>/gi, ' ');
  s = s.replace(/<\/(?:p|li|tr|h[1-6]|div|table|ul|ol|blockquote|pre)\s*>/gi, '\n');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  // tidy cell separators per line, then join lines with the requested separator
  s = s
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t ]+/g, ' ').replace(/(?:\s*\|\s*)+$/g, '').replace(/^(?:\s*\|\s*)+/g, '').trim())
    .filter((l) => l.length > 0)
    .join(sep);
  return s;
}

/** Truncate to max characters with an ellipsis. */
export function truncate(s, max) {
  const t = str(s);
  if (t.length <= max) return t;
  return t.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}

/** Natural-language list: "a", "a and b", "a, b and c". */
export function joinList(items, conj = 'and') {
  const xs = arr(items).filter((x) => str(x) !== '');
  if (xs.length === 0) return '';
  if (xs.length === 1) return String(xs[0]);
  return `${xs.slice(0, -1).join(', ')} ${conj} ${xs[xs.length - 1]}`;
}

/** Pluralise a count with a noun. */
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Clamp a number into [lo, hi]. */
export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Compare helper for deterministic sorting of strings. */
export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
