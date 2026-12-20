/**
 * KVS repositories: config, analyses, part holds, hash-chained ledger, sample manifest, misc caches.
 * Key layout follows docs/ARCHITECTURE.md section 3.
 */
import { kvs as forgeKvs, WhereConditions } from '@forge/kvs';
import { mergeConfig, createLedgerEvent, verifyLedger } from '../domain/index.js';
import { normalizePart, sanitizeKeyPart, isoNow } from './util.js';
import { request, route, withTimeout, sleep, log, logError } from './http.js';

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

/** Error thrown by kvCreate when the key is already taken. */
export class KeyExistsError extends Error {
  constructor(key) {
    super(`KVS key already exists: ${key}`);
    this.name = 'KeyExistsError';
    this.key = key;
  }
}

/**
 * Atomic create: write only if the key does not exist yet (keyPolicy FAIL_IF_EXISTS).
 * Throws KeyExistsError when another writer got there first.
 */
export async function kvCreate(key, value) {
  try {
    await store.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (err) {
    // The service rejects the write when the key exists; anything else is a real error.
    let existing;
    try {
      existing = await store.get(key);
    } catch {
      throw err;
    }
    if (existing !== undefined && existing !== null) throw new KeyExistsError(key);
    throw err;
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

export async function getConfig({ retry = false } = {}) {
  try {
    return mergeConfig(await getStoredConfig());
  } catch (err) {
    if (retry) return getConfig(); // the gate: one hiccup must not swap in the default statuses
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
  const trimmed = (imp.documents || []).length > 40 || (imp.tickets || []).length > 40;
  if (trimmed) {
    a.warnings = [...(a.warnings || []).slice(0, 12), `Only the first 40 documents and tickets are stored, of ${(imp.documents || []).length} document(s) and ${(imp.tickets || []).length} ticket(s) found.`];
  }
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

/** Jira issue property that anchors the ledger head outside KVS (tail-truncation detection). */
export const LEDGER_ANCHOR_PROPERTY = 'rippleguard-ledger';
const MAX_APPEND_ATTEMPTS = 40;

/** Head pointer: a hint to the last event (strongly consistent read via kvs.get). May lag behind. */
export async function getLedgerHead(ecoKey) {
  return kvGet(ledgerHeadKey(ecoKey));
}

/** Anchor the ledger head on the ECO itself. Only ever moves forward. Best effort, never throws. */
async function writeAnchor(ecoKey, event) {
  try {
    const current = await getLedgerAnchor(ecoKey);
    // The property is user-writable, so it is only ever a mirror of the KVS anchor: always restore the truth.
    if (current && current.seq === event.seq && current.hash === event.hash) return;
    await withTimeout(
      request('jira', 'app', route`/rest/api/3/issue/${ecoKey}/properties/${LEDGER_ANCHOR_PROPERTY}`, {
        method: 'PUT',
        body: { seq: event.seq, hash: event.hash, ts: event.ts }
      }),
      3000,
      'ledger anchor'
    );
  } catch (err) {
    logError('ledger.anchor', err, { ecoKey, seq: event.seq });
  }
}

/** A second anchor in KVS, so deleting or rewriting the Jira property alone doesn't hide a truncation. */
const kvAnchorKey = (ecoKey) => `ledgeranchor:${sanitizeKeyPart(ecoKey)}`;
async function writeKvAnchor(ecoKey, event) {
  try {
    const cur = await kvGet(kvAnchorKey(ecoKey));
    if (!cur || (Number(cur.seq) || 0) < event.seq) await kvSet(kvAnchorKey(ecoKey), { seq: event.seq, hash: event.hash, ts: event.ts });
  } catch (err) {
    logError('ledger.kvAnchor', err, { ecoKey });
  }
}

/** The anchored `{ seq, hash, ts }` for an ECO, null when there is none, undefined when it cannot be read. */
export async function getLedgerAnchor(ecoKey) {
  try {
    const res = await withTimeout(
      request('jira', 'app', route`/rest/api/3/issue/${ecoKey}/properties/${LEDGER_ANCHOR_PROPERTY}`, { allowStatuses: [404] }),
      4000,
      'ledger anchor read'
    );
    if (res.status === 404) return null;
    const v = res.body?.value;
    return v && Number.isFinite(Number(v.seq)) && typeof v.hash === 'string' ? { seq: Number(v.seq), hash: v.hash, ts: v.ts || null } : null;
  } catch (err) {
    logError('ledger.anchorRead', err, { ecoKey });
    return undefined;
  }
}

/**
 * Append a hash-chained event. Each event row is created atomically (FAIL_IF_EXISTS), so two writers
 * can never both take the same sequence number. On a conflict the writer reads the event that took the
 * slot, chains from it and tries the next slot; a lagging head pointer is caught up the same way.
 * After the write the head pointer and the Jira anchor are advanced.
 */
export async function appendLedger(ecoKey, { type, actorAccountId, summary, data }) {
  const input = {
    ecoKey,
    type,
    actorAccountId: actorAccountId || null,
    summary: String(summary || type).slice(0, 500),
    data: data || {}
  };
  let prev = await getLedgerHead(ecoKey);
  for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt++) {
    const event = await createLedgerEvent(prev || null, input);
    const key = ledgerEventKey(ecoKey, event.seq);
    try {
      await kvCreate(key, event);
    } catch (err) {
      if (!(err instanceof KeyExistsError)) throw err;
      const occupant = await kvGet(key);
      if (!occupant) throw err;
      prev = occupant;
      if (attempt > 4) await sleep(5 + Math.floor(Math.random() * 25));
      continue;
    }
    try {
      const head = await getLedgerHead(ecoKey);
      if (!head || (Number(head.seq) || 0) < event.seq) await kvSet(ledgerHeadKey(ecoKey), event);
    } catch (err) {
      logError('ledger.head', err, { ecoKey, seq: event.seq }); // the head is only a hint; the next append catches up
    }
    await writeKvAnchor(ecoKey, event);
    await writeAnchor(ecoKey, event);
    log('ledger.append', { ecoKey, type, seq: event.seq });
    return event;
  }
  throw new Error(`Could not append ledger event for ${ecoKey} after ${MAX_APPEND_ATTEMPTS} concurrent attempts`);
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

const MAX_GAP_FILL = 200;
const MAX_FORWARD_PROBE = 25;

/**
 * Read a ledger. KVS queries are eventually consistent, so the result is completed with strongly consistent
 * reads: every missing sequence number up to the highest known one (head pointer, `upTo`, listed rows) is
 * fetched with `kvs.get`, and slots after it are probed until the first empty one (a lagging head pointer).
 * A slot that is still empty afterwards really is missing and verification reports the gap.
 */
async function loadLedger(ecoKey, upTo = 0) {
  const [rows, head] = await Promise.all([kvList(ledgerPrefix(ecoKey), { max: 5000 }), getLedgerHead(ecoKey)]);
  const bySeq = new Map();
  for (const r of rows) if (r.value && Number.isFinite(Number(r.value.seq))) bySeq.set(Number(r.value.seq), r.value);
  let top = Math.max(0, Number(upTo) || 0, Number(head?.seq) || 0, ...bySeq.keys());
  const missing = [];
  for (let s = 1; s <= top && missing.length < MAX_GAP_FILL; s++) if (!bySeq.has(s)) missing.push(s);
  await Promise.all(
    missing.map(async (s) => {
      const e = await kvGet(ledgerEventKey(ecoKey, s));
      if (e) bySeq.set(s, e);
    })
  );
  if (head && !bySeq.has(Number(head.seq))) bySeq.set(Number(head.seq), head);
  for (let i = 0; i < MAX_FORWARD_PROBE; i++) {
    const next = await kvGet(ledgerEventKey(ecoKey, top + 1));
    if (!next) break;
    top += 1;
    bySeq.set(top, next);
  }
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}

export async function getLedger(ecoKey) {
  return loadLedger(ecoKey);
}

/**
 * Check a verified chain against its external anchor.
 * @returns {{ ok: boolean|null, reason: string|null }} ok null = no anchor or anchor unreadable
 */
export function checkAnchor(events, anchor) {
  if (anchor === undefined) return { ok: null, reason: 'The Jira anchor could not be read; only the hash chain was verified.' };
  if (!anchor) return { ok: null, reason: null };
  const match = events.find((e) => Number(e.seq) === anchor.seq);
  const last = events[events.length - 1];
  if (!match) {
    return {
      ok: false,
      reason: `Ledger truncated: the Jira anchor records event #${anchor.seq}, but the stored chain ${last ? `ends at #${last.seq}` : 'is empty'}.`
    };
  }
  if (match.hash !== anchor.hash) return { ok: false, reason: `Ledger rewritten: event #${anchor.seq} no longer matches the hash anchored in Jira.` };
  return { ok: true, reason: null };
}

export async function getLedgerWithVerification(ecoKey, { anchor: withAnchor = true } = {}) {
  const jiraAnchor = withAnchor ? await getLedgerAnchor(ecoKey) : null;
  const kvAnchor = withAnchor ? await kvGet(kvAnchorKey(ecoKey)).catch(() => null) : null;
  const anchors = [jiraAnchor, kvAnchor].filter(Boolean);
  const anchor = kvAnchor || anchors[0] || (jiraAnchor === undefined ? undefined : null);
  const events = await loadLedger(ecoKey, anchor?.seq || 0);
  let verification;
  try {
    verification = await verifyLedger(events);
  } catch (err) {
    logError('ledger.verify', err, { ecoKey });
    verification = { valid: false, count: events.length, brokenAt: null, headHash: null, error: err.message, reason: err.message };
  }
  // The KVS anchor is authoritative (only the app can write it). The Jira property is user-writable, so a
  // disagreement there is reported as a warning and never marks the ledger as tampered by itself.
  let anchorCheck;
  let anchorWarning = null;
  if (kvAnchor) {
    anchorCheck = checkAnchor(events, kvAnchor);
    if (jiraAnchor) {
      const j = checkAnchor(events, jiraAnchor);
      if (j.ok === false) anchorWarning = 'The Jira anchor property disagrees with the ledger and was ignored (it can be edited by any issue editor); it is restored on the next event.';
    }
  } else {
    anchorCheck = checkAnchor(events, anchor);
  }
  if (!kvAnchor && (anchor === undefined || (jiraAnchor === undefined && anchors.length === 0))) anchorCheck = { ok: null, reason: 'No ledger anchor could be read; only the hash chain was verified.' };
  else if (!anchors.length && events.length) anchorCheck = { ok: null, reason: 'The ledger has no anchor, so deleted trailing events cannot be detected; only the hash chain was verified.' };
  verification = {
    ...verification,
    anchor: anchor || null,
    anchorOk: anchorCheck.ok,
    anchorWarning,
    unverified: anchorCheck.ok === null && !!anchorCheck.reason,
    valid: !!verification.valid && anchorCheck.ok !== false,
    reason: verification.valid ? anchorCheck.reason || verification.reason || null : verification.reason
  };
  return { events, verification };
}

export async function deleteLedger(ecoKey) {
  const events = await loadLedger(ecoKey);
  const rows = await kvList(ledgerPrefix(ecoKey), { max: 5000 });
  const keys = new Set([...rows.map((r) => r.key), ...events.map((e) => ledgerEventKey(ecoKey, e.seq))]);
  for (const k of keys) await kvDelete(k);
  await kvDelete(ledgerHeadKey(ecoKey));
  await kvDelete(kvAnchorKey(ecoKey));
  return keys.size;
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

/**
 * Approval decisions already written to the ledger. One marker per decision, created atomically, so two
 * concurrent gate evaluations never log the same sign-off twice.
 */
const decisionPrefix = (ecoKey) => `approvaldecision:${sanitizeKeyPart(ecoKey)}:`;
const decisionKey = (ecoKey, decisionId) => `${decisionPrefix(ecoKey)}${sanitizeKeyPart(decisionId)}`.slice(0, 480);
/** True when this call claimed the decision (it was not recorded before). */
export async function claimDecision(ecoKey, decisionId) {
  try {
    await kvCreate(decisionKey(ecoKey, decisionId), { at: isoNow() });
    return true;
  } catch (err) {
    if (err instanceof KeyExistsError) return false;
    throw err;
  }
}
export const releaseDecision = (ecoKey, decisionId) => kvDelete(decisionKey(ecoKey, decisionId));

/** Small index of tracked ECOs: `{ parts, revisionId, revisionNumber, approvalIds, active, statusCategory, ... }`. */
const ecoIndexKey = (ecoKey) => `eco:${sanitizeKeyPart(ecoKey)}`;
export const getEcoIndex = (ecoKey) => kvGet(ecoIndexKey(ecoKey));
export const setEcoIndex = (ecoKey, value) => kvSet(ecoIndexKey(ecoKey), { ...value, ecoKey, updatedAt: isoNow() });
/** Read-modify-write of the ECO index (last writer wins on the fields it changes). */
export async function updateEcoIndex(ecoKey, patchFn) {
  const prev = (await getEcoIndex(ecoKey)) || {};
  const next = { ...prev, ...(patchFn(prev) || {}) };
  await setEcoIndex(ecoKey, next);
  return next;
}

/** Approval task (by stable issue id) → the ECO, department and revision it was created for. */
const approvalIndexKey = (issueId) => `approvalidx:${sanitizeKeyPart(issueId)}`;
export const getApprovalIndex = (issueId) => kvGet(approvalIndexKey(issueId));
export const setApprovalIndex = (issueId, value) => kvSet(approvalIndexKey(issueId), value);
export const deleteApprovalIndex = (issueId) => kvDelete(approvalIndexKey(issueId));

/**
 * Short-lived mutex (FAIL_IF_EXISTS). Returns a token, or null when someone else holds a fresh lock.
 * A lock older than `ttlMs` is considered abandoned and taken over.
 */
export async function acquireLock(name, ttlMs = 90_000) {
  const key = `lock:${sanitizeKeyPart(name)}`;
  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  try {
    await kvCreate(key, { token, at: Date.now() });
    return token;
  } catch (err) {
    if (!(err instanceof KeyExistsError)) throw err;
  }
  const held = await kvGet(key);
  if (held && Date.now() - (Number(held.at) || 0) < ttlMs) return null;
  await kvSet(key, { token, at: Date.now() });
  return token;
}
export async function releaseLock(name, token) {
  const key = `lock:${sanitizeKeyPart(name)}`;
  try {
    const held = await kvGet(key);
    if (!held || held.token === token) await kvDelete(key);
  } catch (err) {
    logError('lock.release', err, { name });
  }
}

/** Last gate evaluation, used by the validator's failure policy. */
const gateStateKey = (ecoKey) => `gatestate:${sanitizeKeyPart(ecoKey)}`;
export const getGateState = (ecoKey) => kvGet(gateStateKey(ecoKey));
export const setGateState = (ecoKey, value) => kvSet(gateStateKey(ecoKey), { ...value, at: isoNow() });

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

/** Remove everything RippleGuard stored for an ECO. Only call this once the ECO itself is gone. */
export async function deleteEcoData(ecoKey) {
  const holds = await deleteHoldsForEco(ecoKey);
  const ledger = await deleteLedger(ecoKey);
  await deleteAnalysis(ecoKey);
  await kvDelete(redlineKey(ecoKey));
  await kvDelete(reportsKey(ecoKey));
  for (const r of await kvList(decisionPrefix(ecoKey), { max: 2000 })) await kvDelete(r.key);
  const index = await getEcoIndex(ecoKey);
  for (const id of index?.approvalIds || []) await kvDelete(approvalIndexKey(id));
  await kvDelete(ecoIndexKey(ecoKey));
  await kvDelete(gateStateKey(ecoKey));
  await kvDelete(`autopilot:${sanitizeKeyPart(ecoKey)}`);
  return { holds, ledger };
}
