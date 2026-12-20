/**
 * Bill-of-materials where-used (pure): which higher assemblies contain a changed part. Edges come from BOM tables on
 * Confluence pages and from an imported CSV. An edge is `{ child, parent }` plus where it was read.
 */
import { extractParts } from './extract.js';
import { arr, str, storageToText, tidyPart, uniq } from './util.js';

const MAX_EDGES_PER_PAGE = 1000;
export const MAX_CSV_ROWS = 10000;

/** Upper-case part number, or null (same rules as the profile's part fields). */
export function bomPart(value) {
  const p = tidyPart(value);
  return p && p.length <= 40 && /^[A-Z0-9][A-Z0-9._\-/ ]*$/.test(p) && /\d/.test(p) ? p : null;
}

const cellsOf = (row) => [...row.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)].map((m) => storageToText(m[2], { blockSeparator: ' ' }).trim());

const PART_HEADER = /^(?:(?:child|component)(?:\s*part)?|part|item|material)\s*(?:number|no\.?|#)$|^(?:p\/n|pn|part|component|child|child part)$/i;
const PARENT_HEADER = /^(?:parent|assembly|next\s+higher\s+assembly|used\s+(?:in|on))(?:\s*(?:part|number|no\.?|#))*$/i;
const LEVEL_HEADER = /^(?:level|lvl|bom\s+level)$/i;

/** The assembly a BOM page describes: an "Assembly: X" line, else the first part number in the title. */
export function assemblyOfPage(title, storage) {
  const text = storageToText(storage);
  const m = /\b(?:assembly|parent)(?:\s*(?:part))?(?:\s*(?:number|no\.?|#))?\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9._\-/]{1,39})/i.exec(text);
  return bomPart(m?.[1]) || bomPart(extractParts(str(title))[0]);
}

/**
 * Read parent → child edges from the tables of a BOM page. A row's parent is its parent column, else the nearest
 * row one level up (indented BOM), else the page's own assembly.
 * @returns {Array<{child:string, parent:string}>}
 */
export function bomEdgesFromPage(title, storage) {
  const out = [];
  const pageAssembly = assemblyOfPage(title, storage);
  for (const table of str(storage).match(/<table\b[\s\S]*?<\/table>/gi) || []) {
    const rows = (table.match(/<tr\b[\s\S]*?<\/tr>/gi) || []).map(cellsOf);
    const header = rows[0] || [];
    const part = header.findIndex((h) => PART_HEADER.test(h));
    if (part < 0) continue;
    const parentCol = header.findIndex((h) => PARENT_HEADER.test(h));
    const levelCol = header.findIndex((h) => LEVEL_HEADER.test(h));
    const stack = [];
    for (const row of rows.slice(1)) {
      const child = bomPart(row[part]);
      if (!child) continue;
      let parent = parentCol >= 0 ? bomPart(row[parentCol]) : null;
      if (levelCol >= 0) {
        const level = Number(String(row[levelCol]).replace(/\./g, '').trim());
        if (Number.isFinite(level)) {
          while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
          parent = parent || stack[stack.length - 1]?.part || null;
          stack.push({ level, part: child });
        }
      }
      parent = parent || pageAssembly;
      if (parent && parent !== child) out.push({ child, parent });
      if (out.length >= MAX_EDGES_PER_PAGE) return out;
    }
  }
  return out;
}

/** Split one CSV line, honouring double quotes. */
function csvCells(line, sep) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === sep && !quoted) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

/**
 * Parse `parent,child` CSV (comma, semicolon or tab; extra columns ignored; header row optional).
 * @returns {{ edges: Array<[string,string]>, skipped: number[], total: number }} edges are [parent, child]
 */
export function parseBomCsv(text) {
  const lines = str(text).split(/\r?\n/).map((l, i) => [l, i + 1]).filter(([l]) => l.trim());
  if (!lines.length) return { edges: [], skipped: [], total: 0 };
  const first = lines[0][0];
  const sep = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ',';
  const header = csvCells(first, sep);
  let parentCol = header.findIndex((h) => PARENT_HEADER.test(h));
  let childCol = header.findIndex((h, i) => i !== parentCol && PART_HEADER.test(h));
  const hasHeader = parentCol >= 0 || childCol >= 0;
  if (parentCol < 0) parentCol = 0;
  if (childCol < 0) childCol = parentCol === 0 ? 1 : 0;
  const seen = new Set();
  const edges = [];
  const skipped = [];
  const data = lines.slice(hasHeader ? 1 : 0);
  for (const [line, number] of data) {
    const cells = csvCells(line, sep);
    const parent = bomPart(cells[parentCol]);
    const child = bomPart(cells[childCol]);
    if (!parent || !child || parent === child) {
      skipped.push(number);
      continue;
    }
    const key = `${parent}\n${child}`;
    if (!seen.has(key)) {
      seen.add(key);
      edges.push([parent, child]);
    }
  }
  return { edges, skipped, total: data.length };
}

/** "SPB 2240" and "SPB2240" are the same part. */
export const partKey = (part) => str(part).replace(/ /g, '');

/**
 * Breadth-first where-used. Cycle-safe.
 * @param {string[]} parts changed parts
 * @param {Array<{child:string, parent:string}>} edges
 * @returns {Array<{part:string, childPart:string, level:number}>} higher assemblies (extra edge fields are kept)
 */
export function whereUsed(parts, edges, { maxDepth = 6, max = 50 } = {}) {
  const byChild = new Map();
  for (const e of arr(edges)) {
    const k = partKey(e.child);
    if (!byChild.has(k)) byChild.set(k, []);
    byChild.get(k).push(e);
  }
  let frontier = uniq(arr(parts).map((p) => str(p).toUpperCase()));
  const seen = new Set(frontier.map(partKey));
  const out = [];
  for (let level = 1; level <= maxDepth && frontier.length; level++) {
    const next = [];
    for (const child of frontier) {
      for (const { parent, child: _c, ...rest } of byChild.get(partKey(child)) || []) {
        if (seen.has(partKey(parent))) continue;
        seen.add(partKey(parent));
        next.push(parent);
        out.push({ ...rest, part: parent, childPart: child, level });
        if (out.length >= max) return out;
      }
    }
    frontier = next;
  }
  return out;
}
