/**
 * Small, dependency-free helpers shared by the integration layer.
 */
import { partSource, tidyPart } from '../domain/index.js';

export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

/** Normalise and validate a Jira issue key; returns null when invalid. */
export function normalizeIssueKey(value) {
  if (typeof value !== 'string') return null;
  const key = value.trim().toUpperCase();
  return ISSUE_KEY_RE.test(key) ? key : null;
}

/** Hold key component: upper case, non-alphanumerics mapped to `_`. */
export function normalizePart(part) {
  return String(part || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '_')
    .slice(0, 120); // keep hold keys well under the 500-char KVS key limit
}

/** Clean a user-supplied part number for display/search (keeps hyphens and single spaces). */
export function cleanPart(part) {
  if (typeof part !== 'string') return null;
  const p = tidyPart(part);
  if (!p || p.length > 40 || !/^[A-Z0-9][A-Z0-9._\-/# ]*$/.test(p)) return null;
  return p;
}

/** KVS keys must stay in a conservative character set. */
export function sanitizeKeyPart(value) {
  return String(value ?? '')
    .replace(/[^A-Za-z0-9:._\-#]/g, '_')
    .slice(0, 200);
}

export function unique(list) {
  return Array.from(new Set((list || []).filter((x) => x !== null && x !== undefined && x !== '')));
}

export function uniqueBy(list, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const k = keyFn(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Escape a phrase for use inside a JQL / CQL double-quoted string, wrapped as an exact phrase. */
export function phrase(value) {
  const inner = String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"\\"${inner}\\""`;
}

/** JQL / CQL clause that finds a part. "SPB 2240" is also searched as "SPB2240", which the index keeps as another word. */
export function partClause(part, fields = ['text']) {
  const spellings = unique([part, String(part).replace(/ /g, '')]);
  return fields.flatMap((f) => spellings.map((s) => `${f} ~ ${phrase(s)}`)).join(' OR ');
}

/** Escape a plain string literal for JQL/CQL. */
export function quote(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', middot: '.', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', bull: '*' };

/** Convert Confluence storage-format XHTML to readable plain text (block-aware). */
export function storageToText(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<ac:parameter[^>]*>[\s\S]*?<\/ac:parameter>/gi, ' ')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(br|hr)\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|ul|ol|blockquote|pre|ac:structured-macro|ac:rich-text-body)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? ' ';
    })
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n[ \n]*/g, '\n')
    .trim();
}

/** Escape text for inclusion in storage-format XHTML. */
export function escapeXml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Find where each part appears in a text. Returns [{ part, snippet }], at most `perPart` per part,
 * snippet is the surrounding line (trimmed to ~200 chars, centred on the match).
 */
export function findPartSnippets(text, parts, perPart = 2, width = 200) {
  const out = [];
  if (!text) return out;
  const lines = String(text).split('\n');
  for (const part of parts || []) {
    if (!part) continue;
    const re = new RegExp(`(^|[^A-Z0-9])${partSource(part)}(?![A-Z0-9])`, 'i');
    let count = 0;
    for (const line of lines) {
      const m = re.exec(line);
      if (!m) continue;
      const idx = m.index + m[1].length;
      const half = Math.floor(width / 2);
      const start = Math.max(0, idx - half);
      const end = Math.min(line.length, idx + part.length + half);
      const snippet = `${start > 0 ? '…' : ''}${line.slice(start, end).trim()}${end < line.length ? '…' : ''}`;
      out.push({ part, snippet });
      if (++count >= perPart) break;
    }
  }
  return out;
}

/** True when `text` mentions `part` as a whole token. */
export function mentionsPart(text, part) {
  if (!text || !part) return false;
  return new RegExp(`(^|[^A-Z0-9])${partSource(part)}(?![A-Z0-9])`, 'i').test(text);
}

/** Extract a Confluence page id from a URL (…/pages/123/… or pageId=123). */
export function pageIdFromUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const m = url.match(/\/pages\/(\d+)/) || url.match(/[?&]pageId=(\d+)/);
  return m ? m[1] : null;
}

export function truncate(s, n) {
  const str = String(s ?? '');
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
}

export function isoNow() {
  return new Date().toISOString();
}

/** `YYYY-MM-DD HH:mm` in UTC. */
export function stamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

export function statusCategoryOf(status) {
  const key = status?.statusCategory?.key;
  if (key === 'done' || key === 'new' || key === 'indeterminate') return key;
  return 'indeterminate';
}

export function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
