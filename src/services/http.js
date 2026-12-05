/**
 * Product request wrapper for Jira, Confluence, JSM and Teamwork Graph.
 *
 * - asUser / asApp selection by a simple string ('user' | 'app').
 * - JSON parsing with typed errors (ProductError carries HTTP status + product message).
 * - 429 / 503 retry with backoff, honouring Retry-After (max 2 retries).
 * - A transport seam (setTransport) so services can be exercised without the Forge runtime.
 */
import api, { route } from '@forge/api';

export { route };

/* ------------------------------------------------------------------ errors */

/** Error codes surfaced to the UI / Rovo. */
export const ErrorCodes = Object.freeze({
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  NOT_ECO: 'NOT_ECO',
  VALIDATION: 'VALIDATION',
  PRODUCT_UNAVAILABLE: 'PRODUCT_UNAVAILABLE',
  INTERNAL: 'INTERNAL'
});

/** Application-level error with a stable code. */
export class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** HTTP error returned by an Atlassian product API. */
export class ProductError extends Error {
  constructor({ product, method, path, status, message, body }) {
    super(message || `${product} ${method} ${path} failed with ${status}`);
    this.name = 'ProductError';
    this.product = product;
    this.method = method;
    this.path = path;
    this.status = status;
    this.body = body;
    this.code = statusToCode(status, product);
  }
}

export class TimeoutError extends Error {
  constructor(label, ms) {
    super(`${label} timed out after ${ms} ms`);
    this.name = 'TimeoutError';
    this.code = ErrorCodes.INTERNAL;
  }
}

function statusToCode(status, product) {
  if (status === 401 || status === 403) return ErrorCodes.FORBIDDEN;
  if (status === 404) return product === 'jira' ? ErrorCodes.NOT_FOUND : ErrorCodes.PRODUCT_UNAVAILABLE;
  if (status === 400 || status === 409 || status === 422) return ErrorCodes.VALIDATION;
  return ErrorCodes.INTERNAL;
}

/** Extract a human-readable message from a product error body. */
export function extractErrorMessage(body, fallback) {
  if (!body) return fallback;
  if (typeof body === 'string') return body.slice(0, 300) || fallback;
  const parts = [];
  if (Array.isArray(body.errorMessages)) parts.push(...body.errorMessages);
  if (body.errors && typeof body.errors === 'object' && !Array.isArray(body.errors)) {
    for (const [field, msg] of Object.entries(body.errors)) parts.push(`${field}: ${msg}`);
  }
  if (Array.isArray(body.errors)) {
    for (const e of body.errors) {
      if (e && (e.title || e.message)) parts.push(e.title || e.message);
    }
  }
  if (body.message) parts.push(body.message);
  if (body.errorMessage) parts.push(body.errorMessage);
  const msg = parts.filter(Boolean).join('; ');
  return msg ? msg.slice(0, 500) : fallback;
}

/** Map any thrown error to `{ code, message }` for envelopes. */
export function toErrorInfo(err) {
  if (!err) return { code: ErrorCodes.INTERNAL, message: 'Unknown error' };
  if (err instanceof AppError) return { code: err.code, message: err.message };
  if (err instanceof ProductError) {
    let message = err.message;
    if (err.code === ErrorCodes.FORBIDDEN) message = `You do not have permission for this ${err.product} operation (${err.status}). ${err.message}`;
    if (err.code === ErrorCodes.PRODUCT_UNAVAILABLE) message = `${capitalize(err.product)} is not available on this site or the resource was not found.`;
    return { code: err.code, message };
  }
  if (err instanceof TimeoutError) return { code: ErrorCodes.INTERNAL, message: err.message };
  return { code: err.code && ErrorCodes[err.code] ? err.code : ErrorCodes.INTERNAL, message: String(err.message || err) };
}

function capitalize(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/* --------------------------------------------------------------- transport */

const defaultTransport = async (product, as, r, init) => {
  const actor = as === 'app' ? api.asApp() : api.asUser();
  if (product === 'confluence') return actor.requestConfluence(r, init);
  return actor.requestJira(r, init);
};

let transport = defaultTransport;
let graphTransport = async (query, variables, operationName) =>
  api.asUser().requestTeamworkGraph(query, variables, operationName);

/** Replace the product transport (tests / smoke scripts). Pass null to restore. */
export function setTransport(fn) {
  transport = fn || defaultTransport;
}
/** Replace the Teamwork Graph transport (tests / smoke scripts). */
export function setGraphTransport(fn) {
  graphTransport = fn || (async (q, v, o) => api.asUser().requestTeamworkGraph(q, v, o));
}

/* ----------------------------------------------------------------- helpers */

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Race a promise against a timeout. The underlying call is not cancelled. */
export function withTimeout(promise, ms, label = 'operation') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(label, ms)), Math.max(1, ms));
    })
  ]).finally(() => clearTimeout(timer));
}

/** Map with bounded concurrency; preserves order. Errors propagate (use allSettled-style fn if needed). */
export async function mapLimit(items, limit, fn) {
  const list = Array.from(items || []);
  const results = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit || 1, list.length)) }, async () => {
    while (true) {
      const i = next++;
      if (i >= list.length) return;
      results[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Like mapLimit but never throws: returns { ok, value | error } per item. */
export async function mapLimitSettled(items, limit, fn) {
  return mapLimit(items, limit, async (item, i) => {
    try {
      return { ok: true, value: await fn(item, i) };
    } catch (error) {
      return { ok: false, error };
    }
  });
}

/** A monotonic deadline helper. */
export function deadline(ms) {
  const end = Date.now() + ms;
  return {
    remaining: () => Math.max(0, end - Date.now()),
    expired: () => Date.now() >= end,
    budget: (cap) => Math.max(250, Math.min(cap, end - Date.now()))
  };
}

function retryAfterMs(res, attempt) {
  const header = res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : null;
  const secs = Number(header);
  if (Number.isFinite(secs) && secs > 0) return Math.min(secs * 1000, 5000);
  return 500 * 2 ** attempt + Math.floor(Math.random() * 200);
}

async function parseBody(res) {
  if (res.status === 204) return null;
  let text = '';
  try {
    text = await res.text();
  } catch {
    return null;
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Perform a product request.
 * @param {'jira'|'confluence'} product
 * @param {'user'|'app'} as
 * @param {import('@forge/api').Route} r  route`...`
 * @param {{ method?: string, body?: any, headers?: object, allowStatuses?: number[], timeoutMs?: number, retries?: number }} [opts]
 * @returns {Promise<any>} parsed JSON (null for empty bodies). With allowStatuses, returns { status, body } for those.
 */
export async function request(product, as, r, opts = {}) {
  const method = (opts.method || 'GET').toUpperCase();
  const headers = { Accept: 'application/json', ...(opts.headers || {}) };
  const init = { method, headers };
  if (opts.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }
  const maxRetries = opts.retries ?? 2;
  const path = r && r.value ? r.value.split('?')[0] : String(r);
  for (let attempt = 0; ; attempt++) {
    const call = transport(product, as, r, init);
    const res = await (opts.timeoutMs ? withTimeout(call, opts.timeoutMs, `${product} ${method} ${path}`) : call);
    if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
      const wait = retryAfterMs(res, attempt);
      console.log(JSON.stringify({ at: 'http.retry', product, method, path, status: res.status, wait }));
      await sleep(wait);
      continue;
    }
    const body = await parseBody(res);
    if (res.ok) return opts.allowStatuses ? { status: res.status, body } : body;
    if (opts.allowStatuses && opts.allowStatuses.includes(res.status)) return { status: res.status, body };
    const message = extractErrorMessage(body, `${product} ${method} ${path} failed with ${res.status}`);
    throw new ProductError({ product, method, path, status: res.status, message, body });
  }
}

/** Convenience client bound to an actor. */
export function client(as = 'user') {
  const mk = (product) => ({
    get: (r, o) => request(product, as, r, { ...o, method: 'GET' }),
    post: (r, body, o) => request(product, as, r, { ...o, method: 'POST', body }),
    put: (r, body, o) => request(product, as, r, { ...o, method: 'PUT', body }),
    del: (r, o) => request(product, as, r, { ...o, method: 'DELETE' })
  });
  return { as, jira: mk('jira'), confluence: mk('confluence') };
}

/**
 * Teamwork Graph GraphQL request (asUser only). Returns { data, errors } and never throws on GraphQL errors;
 * throws ProductError on HTTP errors.
 */
export async function graphql(query, variables = {}, operationName, timeoutMs = 6000) {
  const res = await withTimeout(graphTransport(query, variables, operationName), timeoutMs, `twg ${operationName || 'query'}`);
  const body = await parseBody(res);
  if (!res.ok) {
    throw new ProductError({
      product: 'teamwork-graph',
      method: 'POST',
      path: '/graphql/twg',
      status: res.status,
      message: extractErrorMessage(body, `Teamwork Graph request failed with ${res.status}`),
      body
    });
  }
  if (!body || typeof body !== 'object') return { data: null, errors: [{ message: 'Empty response' }] };
  return { data: body.data ?? null, errors: Array.isArray(body.errors) ? body.errors : [] };
}

/** Structured log helper. */
export function log(at, fields = {}) {
  try {
    console.log(JSON.stringify({ at, ...fields }));
  } catch {
    console.log(at);
  }
}
export function logError(at, err, fields = {}) {
  const info = err instanceof Error ? { error: err.message, status: err.status, code: err.code } : { error: String(err) };
  try {
    console.error(JSON.stringify({ at, ...fields, ...info }));
  } catch {
    console.error(at, err);
  }
}
