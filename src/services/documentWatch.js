/**
 * Has a controlled document (SOP, work instruction, BOM, test procedure, spec, drawing) changed since the analysis?
 * Read as the app and reported as numbers only, so nothing restricted is named.
 */
import { classifyDocKind } from '../domain/index.js';
import { mapLimitSettled, logError } from './http.js';
import * as confluence from './confluence.js';
import { partClause } from './util.js';

const MAX_WATCHED = 200;
const MAX_SINGLE_READS = 10;

/** `{ pageId: version }` of the controlled documents an analysis looked at. Kept in the ECO index, which is never shown. */
export function versionsOf(documents) {
  return Object.fromEntries(
    documents
      .filter((d) => d.docKind !== 'other' && d.pageVersion)
      .slice(0, MAX_WATCHED)
      .map((d) => [String(d.id), d.pageVersion])
  );
}

/**
 * @param {{ createdAt: string, capabilities?: object }} analysis
 * @param {Record<string, number>|undefined} versions as recorded by that analysis; earlier versions recorded none
 * @param {string[]} parts the parts being changed
 * @returns {Promise<{ changed: number, unchecked: number }>}
 */
export async function changedSince(analysis, versions, parts, { timeoutMs } = {}) {
  const none = { changed: 0, unchecked: 0 };
  const since = Date.parse(analysis.createdAt);
  if (!versions || analysis.capabilities?.confluence === false || !Number.isFinite(since)) return none;
  const ids = Object.keys(versions);
  const [now, recent] = await Promise.all([currentVersions(ids, timeoutMs), parts.length ? recentPages(parts, since, timeoutMs) : []]);
  const changed = new Set(ids.filter((id) => now.has(id) && now.get(id) !== versions[id]));
  // New documents, documents that name the part only now, and replaced attachments (these don't change the page version).
  for (const h of recent) {
    if (h.id in versions && !h.attachment) continue;
    if (classifyDocKind(`${h.title} ${h.attachment || ''}`, h.labels) !== 'other') changed.add(h.id);
  }
  return { changed: changed.size, unchecked: ids.filter((id) => !now.has(id)).length };
}

async function currentVersions(ids, timeoutMs) {
  if (!ids.length) return new Map();
  const found = await confluence.pageVersions('app', ids, { timeoutMs }).catch((err) => {
    logError('documents.versions', err);
    return new Map();
  });
  const missing = ids.filter((id) => !found.has(id)).slice(0, MAX_SINGLE_READS);
  const single = await mapLimitSettled(missing, 5, (id) => confluence.getPage('app', id, { body: false, timeoutMs }));
  single.forEach((r, i) => {
    if (r.ok && r.value.version) found.set(missing[i], r.value.version);
  });
  return found;
}

async function recentPages(parts, since, timeoutMs) {
  const minutes = Math.max(1, Math.ceil((Date.now() - since) / 60000) + 1);
  const cql = `type in (page, attachment) AND (${parts.map((p) => partClause(p)).join(' OR ')}) AND lastmodified >= now("-${minutes}m")`;
  const { hits } = await confluence.searchAll('app', cql, { max: 50, budget: timeoutMs ? () => timeoutMs : undefined });
  return hits.filter((h) => Date.parse(h.lastModified) > since && !/^ECO Audit Report — /.test(h.title));
}
