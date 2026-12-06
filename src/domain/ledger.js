/**
 * Tamper-evident, SHA-256 hash-chained audit ledger.
 * hash = sha256(prevHash + canonicalJSON({ecoKey, seq, ts, type, actorAccountId, summary, data}))
 */
import { createHash } from 'node:crypto';
import { arr, isPlainObject, str } from './util.js';

/** prevHash of the first event in every chain. */
export const GENESIS_HASH = '0'.repeat(64);

/** Allowed ledger event types. */
export const LEDGER_EVENT_TYPES = Object.freeze([
  'ECO_ANALYZED',
  'APPROVALS_CREATED',
  'APPROVAL_COMPLETED',
  'REDLINES_POSTED',
  'GATE_BLOCKED',
  'GATE_PASSED',
  'REPORT_PUBLISHED',
  'PROFILE_UPDATED',
  'SIMULATION_CONVERTED',
  'APPROVAL_REJECTED',
  'APPROVALS_SUPERSEDED',
  'ECO_RELEASED',
  'ECO_REOPENED',
]);

/**
 * Canonical JSON: object keys sorted recursively, undefined object members omitted, undefined array items and
 * non-finite numbers become null, Dates become ISO strings. Stable across runtimes.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJSON(value) {
  return JSON.stringify(canonicalize(value, new WeakSet()));
}

function canonicalize(v, seen) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'function' || typeof v === 'symbol') return null;
  if (typeof v === 'object') {
    if (seen.has(v)) return null; // cycles are not representable
    seen.add(v);
    let out;
    if (Array.isArray(v)) out = v.map((x) => canonicalize(x, seen));
    else {
      out = {};
      for (const k of Object.keys(v).sort()) {
        const x = v[k];
        if (x === undefined || typeof x === 'function' || typeof x === 'symbol') continue;
        out[k] = canonicalize(x, seen);
      }
    }
    seen.delete(v);
    return out;
  }
  return null;
}

/** SHA-256 hex digest of a UTF-8 string. */
export function sha256Hex(s) {
  return createHash('sha256').update(str(s), 'utf8').digest('hex');
}

/**
 * Compute the hash of an event from its hashed fields and prevHash.
 * @param {object} event
 * @returns {string}
 */
export function computeEventHash(event) {
  const e = event || {};
  const body = {
    ecoKey: e.ecoKey ?? null,
    seq: e.seq,
    ts: e.ts,
    type: e.type,
    actorAccountId: e.actorAccountId ?? null,
    summary: e.summary ?? '',
    data: e.data ?? {},
  };
  return sha256Hex(str(e.prevHash) + canonicalJSON(body));
}

function toIso(ts) {
  if (ts instanceof Date && Number.isFinite(ts.getTime())) return ts.toISOString();
  if (typeof ts === 'string' && ts.trim()) return ts;
  if (typeof ts === 'number' && Number.isFinite(ts)) return new Date(ts).toISOString();
  return new Date().toISOString();
}

/**
 * Create the next ledger event, chained to prevEvent (or to GENESIS_HASH when prevEvent is null).
 * @param {object|null} prevEvent
 * @param {{ecoKey:string, type:string, actorAccountId?:string|null, summary?:string, data?:object}} input
 * @param {string|Date|number} [ts] timestamp (defaults to now; pass one for deterministic output)
 * @returns {{ecoKey:string, seq:number, ts:string, type:string, actorAccountId:string|null, summary:string, data:object, prevHash:string, hash:string}}
 */
export function createLedgerEvent(prevEvent, input, ts) {
  const i = input && typeof input === 'object' ? input : {};
  const prev = prevEvent && typeof prevEvent === 'object' ? prevEvent : null;
  const event = {
    ecoKey: str(i.ecoKey) || (prev ? str(prev.ecoKey) : '') || null,
    seq: prev ? (Number(prev.seq) || 0) + 1 : 1,
    ts: toIso(ts),
    type: str(i.type) || 'UNKNOWN',
    actorAccountId: str(i.actorAccountId) || null,
    summary: str(i.summary),
    data: isPlainObject(i.data) || Array.isArray(i.data) ? JSON.parse(canonicalJSON(i.data)) : {},
    prevHash: prev && typeof prev.hash === 'string' ? prev.hash : GENESIS_HASH,
  };
  event.hash = computeEventHash(event);
  return event;
}

/**
 * Verify a hash chain. Events are ordered by seq; the first must chain from GENESIS_HASH, seqs must be contiguous,
 * each prevHash must equal the previous hash, and each hash must match the recomputed hash.
 * @param {Array<object>} events
 * @returns {{valid:boolean, count:number, brokenAt:number|null, headHash:string, reason:string|null}}
 *   headHash is the hash of the last verified event (GENESIS_HASH when none).
 */
export function verifyLedger(events) {
  const list = arr(events)
    .filter((e) => e && typeof e === 'object')
    .slice()
    .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  let expectedPrev = GENESIS_HASH;
  let expectedSeq = list.length ? Number(list[0].seq) : 1;
  if (list.length && expectedSeq !== 1) {
    return { valid: false, count: list.length, brokenAt: Number(list[0].seq) || null, headHash: GENESIS_HASH, reason: 'Chain does not start at seq 1' };
  }
  for (const e of list) {
    const seq = Number(e.seq);
    let reason = null;
    if (seq !== expectedSeq) reason = `Sequence gap: expected ${expectedSeq}, found ${e.seq}`;
    else if (e.prevHash !== expectedPrev) reason = `prevHash mismatch at seq ${seq}`;
    else if (e.hash !== computeEventHash(e)) reason = `Hash mismatch at seq ${seq} (event content altered)`;
    if (reason) return { valid: false, count: list.length, brokenAt: Number.isFinite(seq) ? seq : null, headHash: expectedPrev, reason };
    expectedPrev = e.hash;
    expectedSeq = seq + 1;
  }
  return { valid: true, count: list.length, brokenAt: null, headHash: expectedPrev, reason: null };
}
