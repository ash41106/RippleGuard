/**
 * Imported bill of materials (admin CSV) and where-used tracing across it and Confluence BOM pages.
 */
import { bomEdgesFromPage, parseBomCsv, partKey, whereUsed, MAX_CSV_ROWS } from '../domain/index.js';
import { AppError, ErrorCodes, mapLimitSettled, log, logError } from './http.js';
import * as confluence from './confluence.js';
import { kvGet, kvSet, kvDelete } from './storage.js';
import { findPartSnippets, partClause, storageToText } from './util.js';

const CHUNK = 2500; // [parent, child] pairs per KVS value, well under the size limit
const MAX_HOPS = 3;
const PARTS_PER_HOP = 4;
const PAGES_PER_PART = 3;

const chunkKey = (i) => `bom:chunk:${i}`;

export async function getBomStatus() {
  return (await kvGet('bom:meta')) || { rows: 0, chunks: 0, updatedAt: null };
}

export async function loadImportedEdges() {
  const { chunks } = await getBomStatus();
  const values = await Promise.all(Array.from({ length: chunks }, (_, i) => kvGet(chunkKey(i))));
  return values.flatMap((v) => v || []).map(([parent, child]) => ({ parent, child, source: 'import' }));
}

export async function clearBom() {
  const { chunks } = await getBomStatus();
  for (let i = 0; i < chunks; i++) await kvDelete(chunkKey(i));
  await kvDelete('bom:meta');
}

/** Replace the imported BOM with the rows of a CSV. */
export async function importBom(csv, accountId = null) {
  const { edges, skipped, total } = parseBomCsv(csv);
  if (!edges.length) throw new AppError(ErrorCodes.VALIDATION, 'No rows with both a parent and a child part number were found. Use one "parent,child" pair per line.');
  if (total > MAX_CSV_ROWS) throw new AppError(ErrorCodes.VALIDATION, `The file has ${total} rows; the limit is ${MAX_CSV_ROWS}.`);
  await clearBom();
  const chunks = Math.ceil(edges.length / CHUNK);
  for (let i = 0; i < chunks; i++) await kvSet(chunkKey(i), edges.slice(i * CHUNK, (i + 1) * CHUNK));
  const meta = { rows: edges.length, chunks, updatedAt: new Date().toISOString(), updatedBy: accountId };
  await kvSet('bom:meta', meta);
  log('bom.imported', { rows: edges.length, skipped: skipped.length });
  return { ...meta, skipped: skipped.slice(0, 20), skippedCount: skipped.length };
}

const edgesOf = (page) => bomEdgesFromPage(page.title, page.storage).map((e) => ({ ...e, source: 'confluence', pageId: page.id, pageTitle: page.title, url: page.url || null }));
export { edgesOf as bomEdgesOfPage };

/**
 * Keep only entries reachable from the changed parts through pages the caller may see (fail closed): hiding one
 * page also hides everything that was only found through it.
 */
export function reachableAssemblies(assemblies, parts, canSee) {
  const known = new Set((parts || []).map((p) => String(p).toUpperCase()));
  return [...(assemblies || [])]
    .sort((a, b) => a.level - b.level)
    .filter((a) => {
      if (!known.has(a.childPart) || (a.source !== 'import' && !canSee(String(a.pageId)))) return false;
      known.add(a.part);
      return true;
    });
}

/**
 * Trace which higher assemblies contain the parts. Starts from the BOM pages already read, then searches Confluence
 * for BOMs that list each assembly found, a few levels up.
 * @returns {Promise<{ assemblies: object[], pages: object[] }>} `pages` = extra BOM pages read on the way
 */
export async function traceAssemblies(as, { parts, seedEdges, readPageIds, dl, searchConfluence, warnings }) {
  const imported = await loadImportedEdges().catch((err) => {
    logError('bom.load', err);
    warnings.push('The imported bill of materials could not be read.');
    return [];
  });
  const edges = [...seedEdges, ...imported];
  const searched = new Set(parts);
  const read = new Set(readPageIds);
  const pages = [];
  for (let hop = 0; searchConfluence && hop < MAX_HOPS; hop++) {
    const frontier = whereUsed(parts, edges)
      .map((a) => a.part)
      .filter((p) => !searched.has(p))
      .slice(0, PARTS_PER_HOP);
    if (!frontier.length || dl.remaining() < 8000) break;
    frontier.forEach((p) => searched.add(p));
    const found = await mapLimitSettled(frontier, 2, async (part) => {
      const cql = `type = page AND title ~ "BOM" AND (${partClause(part)})`;
      const hits = await confluence.searchPages(as, cql, { limit: 10, timeoutMs: dl.budget(3000) });
      return { part, hits: hits.filter((h) => !read.has(h.id)).slice(0, PAGES_PER_PART) };
    });
    for (const r of found) {
      if (!r.ok) continue;
      for (const hit of r.value.hits) {
        if (read.has(hit.id) || dl.remaining() < 6000) continue;
        read.add(hit.id);
        try {
          const page = await confluence.getPage(as, hit.id, { body: true, timeoutMs: dl.budget(3000) });
          const fresh = edgesOf(page);
          if (!fresh.some((e) => partKey(e.child) === partKey(r.value.part))) continue;
          edges.push(...fresh);
          pages.push({ ...page, matches: findPartSnippets(storageToText(page.storage), [r.value.part], 1) });
        } catch (err) {
          logError('bom.page', err, { pageId: hit.id });
        }
      }
    }
  }
  return { assemblies: whereUsed(parts, edges), pages };
}
