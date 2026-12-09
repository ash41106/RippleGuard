/**
 * Capability detection (which products / features are reachable) and diagnostics.
 */
import * as jira from './jira.js';
import * as confluence from './confluence.js';
import * as jsm from './jsm.js';
import * as twg from './teamworkGraph.js';
import * as llm from './llm.js';
import { getConfig, cacheGet, cacheSet, kvGet, kvSet, kvDelete } from './storage.js';
import { withTimeout, logError } from './http.js';

const TTL = 10 * 60 * 1000;

async function check(fn, ms = 6000) {
  try {
    return { ok: true, value: await withTimeout(fn(), ms, 'capability probe') };
  } catch (error) {
    return { ok: false, error };
  }
}

/** { confluence, jsm, llm, teamworkGraph } booleans, cached for 10 minutes. */
export async function getCapabilities({ refresh = false } = {}) {
  if (!refresh) {
    const cached = await cacheGet('capabilities');
    if (cached) return cached;
  }
  const config = await getConfig();
  const [c, j, t, last] = await Promise.all([
    check(() => confluence.listSpaces('user', 1)),
    check(() => jsm.listServiceDesks('user', 1)),
    twg.probe(5000),
    llm.lastLlmStatus().catch(() => null)
  ]);
  const caps = {
    confluence: c.ok,
    jsm: j.ok,
    llm: !!config.ai?.narratives && (!last || last.ok !== false),
    teamworkGraph: t.status === 'ok'
  };
  await cacheSet('capabilities', caps, TTL).catch(() => {});
  return caps;
}

/** Full diagnostics for the settings page. Every entry is { status: 'ok'|'warn'|'error', detail }. */
export async function diagnostics() {
  const config = await getConfig();
  const [jr, cf, sd, graph, ai, st] = await Promise.all([
    check(async () => {
      const [me, site] = await Promise.all([jira.getMyself('user'), jira.getSiteUrl('user')]);
      return { me, site };
    }),
    check(() => confluence.listSpaces('user', 25)),
    check(() => jsm.listServiceDesks('user', 50)),
    twg.probe(6000),
    llm.probe(config),
    check(async () => {
      const key = `diag:${Date.now()}`;
      await kvSet(key, { ok: true });
      const v = await kvGet(key);
      await kvDelete(key);
      if (!v?.ok) throw new Error('read-after-write failed');
      return true;
    })
  ]);
  // A reachable echo does not prove the curated queries work, so run one real read as the current user.
  let graphRead = { status: 'skipped', detail: 'not run' };
  if (graph.status === 'ok' && jr.ok) {
    graphRead = await twg.selfTest(jr.value.me?.accountId).catch((err) => ({ status: 'error', detail: err.message }));
  }
  const out = {
    jira: jr.ok ? { status: 'ok', detail: `Connected as ${jr.value.me?.displayName || 'current user'} on ${jr.value.site || 'this site'}` } : { status: 'error', detail: jr.error.message },
    confluence: cf.ok
      ? cf.value.length
        ? { status: 'ok', detail: `${cf.value.length}${cf.value.length >= 25 ? '+' : ''} space(s) visible` }
        : { status: 'warn', detail: 'Confluence reachable but no spaces are visible to you' }
      : { status: confluence.isUnavailable(cf.error) ? 'warn' : 'error', detail: confluence.isUnavailable(cf.error) ? 'Confluence is not installed or not accessible; document impact is disabled.' : cf.error.message },
    jsm: sd.ok
      ? sd.value.length
        ? { status: 'ok', detail: `${sd.value.length} service desk(s) visible` }
        : { status: 'warn', detail: 'JSM reachable but no service desks are visible to you' }
      : { status: 'warn', detail: 'Jira Service Management is not installed or not accessible; supplier requests use Jira work items.' },
    teamworkGraph:
      graph.status !== 'ok'
        ? { status: 'warn', detail: `Teamwork Graph unavailable (enrichment skipped): ${graph.detail}` }
        : graphRead.status === 'ok'
          ? { status: 'ok', detail: `Teamwork Graph reachable; ${graphRead.detail}` }
          : { status: 'warn', detail: `Teamwork Graph reachable, but the curated read failed: ${graphRead.detail}` },
    llm: ai,
    storage: st.ok ? { status: 'ok', detail: 'Forge KVS read/write OK' } : { status: 'error', detail: st.error.message }
  };
  await cacheSet(
    'capabilities',
    { confluence: cf.ok, jsm: sd.ok, llm: ai.status === 'ok', teamworkGraph: graph.status === 'ok' },
    TTL
  ).catch((err) => logError('diagnostics.cache', err));
  return out;
}
