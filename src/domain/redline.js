/**
 * SOP redlines: find where the current part appears in a Confluence storage-format page and render
 * old-vs-new as storage-format XHTML suitable for a footer comment.
 */
import { arr, escapeRegExp, escapeXml, storageToText, str, truncate } from './util.js';

const MAX_CHANGES = 20;
const MAX_BLOCK_CHARS = 600;
const RED = 'rgb(191,38,0)';
const GREEN = 'rgb(0,102,68)';

/** Case-insensitive, alphanumeric-boundary regex for a part number. */
function partRegex(part, flags = 'gi') {
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(part)}(?![A-Za-z0-9])`, flags);
}

/** Find block elements (tr, p, li, h1-h6), keeping only outermost blocks. */
function findBlocks(html) {
  const found = [];
  const re = /<(tr|p|li|h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    found.push({ start: m.index, end: m.index + m[0].length, tag: m[1].toLowerCase(), inner: m[2] });
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let lastEnd = -1;
  for (const b of found) {
    if (b.start >= lastEnd) {
      out.push(b);
      lastEnd = b.end;
    }
  }
  return out;
}

const HISTORY_HEADING = /(?:revision|change|document)\s+(?:history|log|record)|history\s+of\s+(?:changes|revisions)/i;

/** [start, end) ranges of "Revision history" sections. They record the past, so they are never redlined. */
function historyRanges(html) {
  const heads = [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi)].map((m) => ({ at: m.index, level: Number(m[1]), text: m[2].replace(/<[^>]+>/g, ' ') }));
  return heads.flatMap((h, i) => {
    if (!HISTORY_HEADING.test(h.text)) return [];
    const next = heads.slice(i + 1).find((x) => x.level <= h.level);
    return [[h.at, next ? next.at : html.length]];
  });
}

/** Window long text around the first match. */
function windowAround(text, re) {
  if (text.length <= MAX_BLOCK_CHARS) return text;
  re.lastIndex = 0;
  const m = re.exec(text);
  re.lastIndex = 0;
  const idx = m ? m.index : 0;
  const start = Math.max(0, idx - Math.floor(MAX_BLOCK_CHARS / 2));
  const end = Math.min(text.length, start + MAX_BLOCK_CHARS);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/** Render plain text with every occurrence of `re` wrapped by `wrap` (all text escaped). */
function highlight(text, re, wrap) {
  let out = '';
  let last = 0;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    out += escapeXml(text.slice(last, m.index)) + wrap(m[0]);
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  re.lastIndex = 0;
  return out + escapeXml(text.slice(last));
}

/**
 * Plain-text snippets around each occurrence of a part in a storage-format body (for Impacts.documents[].matches).
 * Overlapping windows are merged; at most 10 snippets are returned.
 * @param {string} storageBody Confluence storage-format XHTML
 * @param {string} part
 * @param {number} [radius=80] characters of context on each side
 * @returns {Array<{part:string, snippet:string}>}
 */
export function extractTextSnippets(storageBody, part, radius = 80) {
  const p = str(part).trim();
  if (!p) return [];
  const text = storageToText(storageBody, { blockSeparator: '\n' }).replace(/\n/g, ' · ');
  const r = Math.max(10, Number(radius) || 80);
  const re = partRegex(p);
  const ranges = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    const s = Math.max(0, m.index - r);
    const e = Math.min(text.length, m.index + m[0].length + r);
    const prev = ranges[ranges.length - 1];
    if (prev && s <= prev[1]) prev[1] = Math.max(prev[1], e);
    else ranges.push([s, e]);
    if (ranges.length > 10) break;
  }
  return ranges.slice(0, 10).map(([s, e]) => ({
    part: p.toUpperCase(),
    snippet: `${s > 0 ? '…' : ''}${text.slice(s, e).trim()}${e < text.length ? '…' : ''}`,
  }));
}

/**
 * Build a redline (old vs new) for one page.
 * @param {{storageBody:string, currentPart:string, proposedPart?:string|null, ecoKey?:string, ecoUrl?:string, pageTitle?:string}} input
 * @returns {{html:string, changes:Array<{before:string, after:string}>, count:number, totalMatches:number, truncated:boolean}}
 */
export function buildRedline(input) {
  const i = input && typeof input === 'object' ? input : {};
  const body = str(i.storageBody);
  const cur = str(i.currentPart).trim();
  const proposed = str(i.proposedPart).trim();
  const replacement = proposed || 'TBD';
  const ecoKey = str(i.ecoKey).trim() || 'ECO';
  const ecoUrl = str(i.ecoUrl).trim();
  const pageTitle = str(i.pageTitle).trim();

  const changes = [];
  let totalMatches = 0;
  if (cur && body) {
    const re = partRegex(cur);
    const seen = new Set();
    const history = historyRanges(body);
    for (const b of findBlocks(body)) {
      if (history.some(([s, e]) => b.start >= s && b.start < e)) continue;
      const text = storageToText(b.tag === 'tr' ? `<tr>${b.inner}</tr>` : b.inner, { blockSeparator: ' ' }).replace(/\s+/g, ' ').trim();
      re.lastIndex = 0;
      if (!text || !re.test(text)) continue;
      re.lastIndex = 0;
      if (seen.has(text)) continue;
      seen.add(text);
      totalMatches++;
      if (changes.length >= MAX_CHANGES) continue;
      const before = windowAround(text, re);
      const after = before.replace(re, () => replacement);
      changes.push({ before, after });
    }
  }

  const ecoRef = ecoUrl ? `<a href="${escapeXml(ecoUrl)}">${escapeXml(ecoKey)}</a>` : `<strong>${escapeXml(ecoKey)}</strong>`;
  const parts = [];
  parts.push(
    `<p><strong>RippleGuard redline</strong> for ${ecoRef}: replace <code>${escapeXml(cur || '?')}</code> with <code>${escapeXml(replacement)}</code>${pageTitle ? ` in <em>${escapeXml(pageTitle)}</em>` : ''}.</p>`,
  );
  if (changes.length) {
    const specs = [...new Set(arr(i.specs).map(str).filter(Boolean))].slice(0, 12);
    parts.push(`<p><strong>Only the part number is changed below.</strong> Check every rating, dimension, torque and tool setting by hand${specs.length ? `; the ECO states ${specs.map(escapeXml).join(', ')}` : ''}.</p>`);
  }
  if (!proposed) parts.push('<p><em>The replacement part is not yet defined (TBD); update this document once the ECO specifies it.</em></p>');

  if (changes.length === 0) {
    parts.push(`<p>No occurrences of <code>${escapeXml(cur || '?')}</code> were found on this page.</p>`);
  } else {
    const reCur = partRegex(cur);
    const reNew = proposed ? partRegex(proposed) : /(?<![A-Za-z0-9])TBD(?![A-Za-z0-9])/g;
    const rows = changes.map((c, idx) => {
      const beforeHtml = highlight(c.before, reCur, (t) => `<span style="color: ${RED};"><s>${escapeXml(t)}</s></span>`);
      const afterHtml = highlight(c.after, reNew, (t) => `<span style="color: ${GREEN};"><strong>${escapeXml(t)}</strong></span>`);
      return `<tr><td>${idx + 1}</td><td>${beforeHtml}</td><td>${afterHtml}</td></tr>`;
    });
    parts.push(`<table><tbody><tr><th>#</th><th>Before</th><th>After</th></tr>${rows.join('')}</tbody></table>`);
    if (totalMatches > changes.length) {
      parts.push(`<p><em>Showing ${changes.length} of ${totalMatches} affected passages.</em></p>`);
    }
  }
  parts.push('<p><em>Generated by RippleGuard. Revise this document through your document-control process; this comment is not an approved revision.</em></p>');

  return {
    html: parts.join(''),
    changes,
    count: changes.length,
    totalMatches,
    truncated: totalMatches > changes.length,
  };
}
