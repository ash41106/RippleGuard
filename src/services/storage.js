/**
 * KVS repositories: config, analyses, part holds, hash-chained ledger, sample manifest, misc caches.
 * Key layout follows docs/ARCHITECTURE.md section 3.
 */
import { kvs as forgeKvs, WhereConditions } from '@forge/kvs';
import { mergeConfig, createLedgerEvent, verifyLedger } from '../domain/index.js';
import { normalizePart, sanitizeKeyPart, isoNow } from './util.js';
import { log, logError } from './http.js';

let store = forgeKvs;
let beginsWith = (prefix) => WhereConditions.beginsWith(prefix);

/** Replace the KVS implementation (smoke scripts). Must implement get/set/delete/query(). */
export function setKvs(impl, beginsWithFn) {
  store = impl || forgeKvs;
  if (beginsWithFn) beginsWith = beginsWithFn;
  else if (!impl) beginsWith = (prefix) => WhereConditions.beginsWith(prefix);
}

const MAX_VALUE_BYTES = 230 * 1024;

/* ------------------------------------------------------------- primitives */

export async function kvGet(key) {
  const v = await store.get(key);
  return v === undefined ? null : v;
}

export async function kvSet(key, value) {
  if (value === null || value === undefined) return store.delete(key);
  return store.set(key, value);
}

export async function kvDelete(key) {
  try {
    await store.delete(key);
  } catch (err) {
    logError('kvs.delete', err, { key });
  }
}

/** Query all entries with a key prefix (paginated). Eventually consistent. */
export async function kvList(prefix, { max = 1000, pageSize = 100 } = {}) {
  const out = [];
  let cursor;
  do {
    let q = store.query().where('key', beginsWith(prefix)).limit(pageSize);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results || []) out.push({ key: r.key, value: r.value });
    cursor = page.nextCursor;
  } while (cursor && out.length < max);
  return out;
}

/* ----------------------------------------------------------------- config */

export async function getStoredConfig() {
  return (await kvGet('config')) || {};
}

export async function getConfig() {
  try {
    return mergeConfig(await getStoredConfig());
  } catch (err) {
    logError('storage.getConfig', err);
    return mergeConfig({});
  }
}

export async function saveConfig(config) {
  const merged = mergeConfig(config || {});
  await kvSet('config', merged);
  return merged;
}

/* --------------------------------------------------------------- analyses */

const analysisKey = (ecoKey) => `analysis:${sanitizeKeyPart(ecoKey)}`;

export async function getAnalysis(ecoKey) {
  return kvGet(analysisKey(ecoKey));
}

/** Trim an analysis so it fits in a KVS value (240 KiB). Mutates a copy. */
export function compactAnalysis(analysis) {
  const a = JSON.parse(JSON.stringify(analysis));
  const size = () => Buffer.byteLength(JSON.stringify(a), 'utf8');
  if (size() <= MAX_VALUE_BYTES) return a;
  const imp = a.impacts || {};
  for (const d of imp.documents || []) {
    d.matches = (d.matches || []).slice(0, 2).map((m) => ({ ...m, snippet: String(m.snippet || '').slice(0, 160) }));
  }
  for (const t of imp.tickets || []) delete t.description;
  if (size() <= MAX_VALUE_BYTES) return a;
  imp.documents = (imp.documents || []).slice(0, 40);
  imp.tickets = (imp.tickets || []).slice(0, 40);
  imp.people = (imp.people || []).slice(0, 40);
  if (a.graph) {
    for (const n of a.graph.nodes || []) n.meta = {};
  }
  if (size() <= MAX_VALUE_BYTES) return a;
  imp.documents = imp.documents.slice(0, 15).map((d) => ({ ...d, matches: (d.matches || []).slice(0, 1) }));
  imp.tickets = imp.tickets.slice(0, 15);
  a.warnings = [...(a.warnings || []).slice(0, 10), 'Stored analysis was truncated to fit storage limits.'];
  return a;
}

export async function saveAnalysis(analysis) {
  const compact = compactAnalysis(analysis);
  await kvSet(analysisKey(analysis.ecoKey), compact);
  return compact;
}

export async function deleteAnalysis(ecoKey) {
  await kvDelete(analysisKey(ecoKey));
}

export async function listAnalyses(max = 500) {
  const rows = await kvList('analysis:', { max });
  return rows.map((r) => r.value).filter(Boolean);
}

/* ------------------------------------------------------------------ holds */

export const holdKey = (part, ecoKey) => `hold:${normalizePart(part)}:${sanitizeKeyPart(ecoKey)}`;

export async function upsertHold(hold) {
  const key = holdKey(hold.part, hold.ecoKey);
  const prev = await kvGet(key);
  const next = { ...(prev || {}), ...hold, updatedAt: isoNow() };
  await kvSet(key, next);
  return next;
}

export async function getHoldsForPart(part) {
  const rows = await kvList(`hold:${normalizePart(part)}:`, { max: 200 });
  return rows.map((r) => r.value).filter(Boolean);
}

export async function listHolds({ activeOnly = false, max = 1000 } = {}) {
  const rows = await kvList('hold:', { max });
  const holds = rows.map((r) => r.value).filter(Boolean);
  return activeOnly ? holds.filter((h) => h.active) : holds;
}

/** Update pendingApprovals / status on every hold of an ECO (parts taken from the stored analysis). */
export async function updateHoldsForEco(ecoKey, parts, patch) {
  const updated = [];
  for (const part of parts || []) {
    const key = holdKey(part, ecoKey);
    const prev = await kvGet(key);
    if (!prev) continue;
    const next = { ...prev, ...patch, updatedAt: isoNow() };
    await kvSet(key, next);
    updated.push(next);
  }
  return updated;
}

export async function deleteHoldsForEco(ecoKey) {
  const holds = await listHolds({ max: 2000 });
  const mine = holds.filter((h) => h.ecoKey === ecoKey);
  for (const h of mine) await kvDelete(holdKey(h.part, h.ecoKey));
  return mine.length;
}

/* ----------------------------------------------------------------- ledger */

const ledgerPrefix = (ecoKey) => `ledger:${sanitizeKeyPart(ecoKey)}:`;
const ledgerEventKey = (ecoKey, seq) => `${ledgerPrefix(ecoKey)}${String(seq).padStart(6, '0')}`;
const ledgerHeadKey = (ecoKey) => `ledgerhead:${sanitizeKeyPart(ecoKey)}`;

/** Head pointer holds the full last event (strongly consistent read via kvs.get). */
export async function getLedgerHead(ecoKey) {
  return kvGet(ledgerHeadKey(ecoKey));
}

/**
 * Append a hash-chained event. Reads the head (strong), builds the event with the domain,
 * writes the event row and then advances the head. A collision on the event key (a concurrent
 * writer) causes a re-read and retry.
 */
export async function appendLedger(ecoKey, { type, actorAccountId, summary, data }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const head = await getLedgerHead(ecoKey);
    const event = await createLedgerEvent(head || null, {
      ecoKey,
      type,
      actorAccountId: actorAccountId || null,
      summary: String(summary || type).slice(0, 500),
      data: data || {}
    });
    const key = ledgerEventKey(ecoKey, event.seq);
    const existing = await kvGet(key);
    if (existing) {
      log('ledger.collision', { ecoKey, seq: event.seq, attempt });
      if (!head || existing.seq >= (head.seq ?? -1)) await kvSet(ledgerHeadKey(ecoKey), existing);
      continue;
    }
    await kvSet(key, event);
    await kvSet(ledgerHeadKey(ecoKey), event);
    log('ledger.append', { ecoKey, type, seq: event.seq });
    return event;
  }
  throw new Error(`Could not append ledger event for ${ecoKey} after concurrent writes`);
}

/** Append, swallowing errors (ledger must never break a user flow). */
export async function appendLedgerSafe(ecoKey, evt) {
  try {
    return await appendLedger(ecoKey, evt);
  } catch (err) {
    logError('ledger.append', err, { ecoKey, type: evt.type });
    return null;
  }
}

export async function getLedger(ecoKey) {
  const rows = await kvList(ledgerPrefix(ecoKey), { max: 5000 });
  const events = rows.map((r) => r.value).filter(Boolean);
  const head = await getLedgerHead(ecoKey);
  // Query results are eventually consistent: make sure the strongly-read head is included.
  if (head && !events.some((e) => e.seq === head.seq)) events.push(head);
  events.sort((a, b) => a.seq - b.seq);
  return events;
}

export async function getLedgerWithVerification(ecoKey) {
  const events = await getLedger(ecoKey);
  let verification;
  try {
    verification = await verifyLedger(events);
  } catch (err) {
    logError('ledger.verify', err, { ecoKey });
    verification = { valid: false, count: events.length, brokenAt: null, headHash: null, error: err.message };
  }
  return { events, verification };
}

export async function deleteLedger(ecoKey) {
  const rows = await kvList(ledgerPrefix(ecoKey), { max: 5000 });
  for (const r of rows) await kvDelete(r.key);
  await kvDelete(ledgerHeadKey(ecoKey));
  return rows.length;
}

/* ----------------------------------------------------- misc repositories */

export const getSampleManifest = () => kvGet('sample:manifest');
export const setSampleManifest = (m) => kvSet('sample:manifest', m);
export const deleteSampleManifest = () => kvDelete('sample:manifest');

const redlineKey = (ecoKey) => `redlines:${sanitizeKeyPart(ecoKey)}`;
export const getRedlineMap = async (ecoKey) => (await kvGet(redlineKey(ecoKey))) || {};
export const setRedlineMap = (ecoKey, map) => kvSet(redlineKey(ecoKey), map);

const reportsKey = (ecoKey) => `reports:${sanitizeKeyPart(ecoKey)}`;
export const getReports = async (ecoKey) => (await kvGet(reportsKey(ecoKey))) || [];
export async function addReport(ecoKey, report) {
  const list = await getReports(ecoKey);
  list.push(report);
  await kvSet(reportsKey(ecoKey), list.slice(-50));
}

const doneKey = (ecoKey) => `approvalsdone:${sanitizeKeyPart(ecoKey)}`;
export const getRecordedDoneApprovals = async (ecoKey) => (await kvGet(doneKey(ecoKey))) || [];
export const setRecordedDoneApprovals = (ecoKey, keys) => kvSet(doneKey(ecoKey), keys);

/** Simple TTL cache entry: { value, expiresAt }. */
export async function cacheGet(key) {
  const entry = await kvGet(`cache:${sanitizeKeyPart(key)}`);
  if (!entry || (entry.expiresAt && entry.expiresAt < Date.now())) return null;
  return entry.value ?? null;
}
export async function cacheSet(key, value, ttlMs) {
  if (value === null || value === undefined) return;
  await kvSet(`cache:${sanitizeKeyPart(key)}`, { value, expiresAt: ttlMs ? Date.now() + ttlMs : null });
}

/** Remove everything RippleGuard stored for an ECO. */
export async function deleteEcoData(ecoKey) {
  const holds = await deleteHoldsForEco(ecoKey);
  const ledger = await deleteLedger(ecoKey);
  await deleteAnalysis(ecoKey);
  await kvDelete(redlineKey(ecoKey));
  await kvDelete(reportsKey(ecoKey));
  await kvDelete(doneKey(ecoKey));
  await kvDelete(`autopilot:${sanitizeKeyPart(ecoKey)}`);
  return { holds, ledger };
}
