// Thin client for the RippleGuard resolver contract (docs/ARCHITECTURE.md §5).
// Every resolver returns { ok: true, data } | { ok: false, error: { code, message } }.
// Outside a Forge iframe (plain `npm run dev` in a browser) a mock backend is used.
// @forge/bridge throws at import time outside a Forge iframe, so it is loaded lazily.
let bridgePromise = null;
export function getBridge() {
  if (!bridgePromise) bridgePromise = import('@forge/bridge');
  return bridgePromise;
}

const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();

/** True when running in a normal browser tab (no Forge host) or when ?mock=1 is set. */
export const MOCK_MODE =
  typeof window === 'undefined' || window.parent === window || params.get('mock') === '1';

export const MOCK_SITE = 'https://rippleguard-demo.atlassian.net';

export class RgError extends Error {
  constructor(code, message, details) {
    super(message || 'Something went wrong');
    this.name = 'RgError';
    this.code = code || 'UNKNOWN';
    this.details = details;
  }
}

let mockModule = null;
async function getMock() {
  if (!mockModule) mockModule = await import('./mock.js');
  return mockModule;
}

function unwrap(name, res) {
  if (res && typeof res === 'object' && 'ok' in res) {
    if (res.ok) return res.data;
    const err = res.error || {};
    throw new RgError(err.code || 'RESOLVER_ERROR', err.message || `${name} failed`, err);
  }
  // Lenient: a resolver that returns bare data still works.
  return res;
}

/** Call a resolver and return its `data`, or throw RgError. */
export async function invoke(name, payload = {}) {
  if (MOCK_MODE) {
    const { mockInvoke } = await getMock();
    return unwrap(name, await mockInvoke(name, payload));
  }
  let res;
  try {
    const { invoke: bridgeInvoke } = await getBridge();
    res = await bridgeInvoke(name, payload);
  } catch (e) {
    throw new RgError('BRIDGE_ERROR', e?.message || `Could not reach RippleGuard (${name})`);
  }
  return unwrap(name, res);
}

function absolute(url) {
  if (!url) return url;
  return /^https?:\/\//i.test(url) ? url : MOCK_SITE + (url.startsWith('/') ? url : `/${url}`);
}

/** Open a URL in a new tab (Jira/Confluence item or external page). */
export function openUrl(url) {
  if (!url) return;
  if (MOCK_MODE) {
    window.open(absolute(url), '_blank', 'noopener,noreferrer');
    return;
  }
  getBridge()
    .then(({ router }) => router.open(url))
    .catch(() => window.open(url, '_blank', 'noopener,noreferrer'));
}

/** Navigate the host product (same tab), e.g. `/browse/ENG-42`. */
export function navigateTo(path) {
  if (!path) return;
  if (MOCK_MODE) {
    window.open(absolute(path), '_blank', 'noopener,noreferrer');
    return;
  }
  getBridge()
    .then(({ router }) => router.navigate(path).catch(() => router.open(path)))
    .catch(() => {});
}

export async function getContext() {
  if (MOCK_MODE) {
    const { mockContext } = await getMock();
    return mockContext();
  }
  try {
    const { view } = await getBridge();
    return await view.getContext();
  } catch {
    return null;
  }
}

export function errorMessage(e) {
  if (!e) return 'Unknown error';
  if (typeof e === 'string') return e;
  return e.message || String(e);
}
