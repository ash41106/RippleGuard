/**
 * Teamwork Graph enrichment (Preview). Curated queries only - raw Cypher is not allowed for new apps.
 *
 * Field names of curated queries are partially unverified, so every response is parsed tolerantly:
 * we walk edges/nodes and pick id/title/name/key/webUrl/url by best effort. Nothing here throws;
 * every function returns { status: 'ok'|'empty'|'error'|'skipped', items, detail }.
 * Requests run asUser only (requestTeamworkGraph is not available asApp), so results are permission-aware.
 */
import { graphql, mapLimitSettled, withTimeout, logError, log } from './http.js';

const CLOUD_ID_RE = /^[a-zA-Z0-9-]{8,64}$/;
const NUM_RE = /^\d+$/;
const ACCOUNT_RE = /^[A-Za-z0-9:_-]{6,128}$/;

export const issueAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const pageAri = (cloudId, pageId) => `ari:cloud:confluence:${cloudId}:page/${pageId}`;
export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;

const lit = (s) => JSON.stringify(String(s));

function errorText(errors) {
  return (errors || []).map((e) => e?.message || String(e)).join('; ').slice(0, 300);
}

/** Recursively collect objects that look like graph nodes. */
export function collectNodes(value, out = [], depth = 0) {
  if (!value || depth > 8) return out;
  if (Array.isArray(value)) {
    for (const v of value) collectNodes(v, out, depth + 1);
    return out;
  }
  if (typeof value !== 'object') return out;
  const hasIdentity = typeof value.id === 'string' || typeof value.key === 'string';
  const hasLabel = value.title || value.name || value.summary || value.displayName;
  if (hasIdentity && (hasLabel || value.webUrl || value.url || value.__typename)) {
    out.push({
      id: value.id || null,
      key: value.key || null,
      title: value.title || value.name || value.summary || value.displayName || null,
      url: value.webUrl || value.url || value.link || null,
      type: value.__typename || null
    });
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === '__typename') continue;
    if (v && typeof v === 'object') collectNodes(v, out, depth + 1);
  }
  return out;
}

/** Count edges (or nodes) in the first connection found. */
export function countEdges(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return 0;
  if (Array.isArray(value.edges)) return value.edges.length;
  if (Array.isArray(value.nodes)) return value.nodes.length;
  for (const v of Object.values(value)) {
    const n = countEdges(v, depth + 1);
    if (n) return n;
  }
  return 0;
}

/** Run the first query variant that returns data without errors. */
async function tryVariants(operationName, variants, timeoutMs) {
  const failures = [];
  for (const [i, q] of variants.entries()) {
    try {
      const { data, errors } = await graphql(q, {}, operationName, timeoutMs);
      if (data && Object.values(data).some((v) => v !== null && v !== undefined)) return { data, errors };
      failures.push(errorText(errors) || 'no data returned (a missing scope, unknown ARI or no permission returns an empty result)');
    } catch (err) {
      failures.push(err.message);
    }
    // Surface the real cause in `forge logs`; without this a bad field name looks like "empty".
    log('twg.variant_failed', { operationName, variant: i + 1, error: failures[failures.length - 1] });
  }
  return { data: null, error: [...new Set(failures)].join(' | ').slice(0, 400) };
}

/** Connectivity probe: query { echo(myString:"ok") } */
export async function probe(timeoutMs = 5000) {
  try {
    const { data, errors } = await graphql('query rippleguard_echo { echo(myString: "ok") }', {}, 'rippleguard_echo', timeoutMs);
    if (data && data.echo) return { status: 'ok', items: [], detail: 'Teamwork Graph reachable' };
    return { status: 'error', items: [], detail: errorText(errors) || 'Echo returned no data' };
  } catch (err) {
    return { status: 'error', items: [], detail: err.message };
  }
}

/** Confluence pages linked from a page (depth-2 ripple). */
export async function linkedPages(cloudId, pageId, timeoutMs = 5000) {
  const ari = lit(pageAri(cloudId, pageId));
  const res = await tryVariants(
    'rippleguard_linked_pages',
    [
      `query rippleguard_linked_pages { confluencePageLinkedConfluencePages(id: ${ari}, first: 25) { edges { node { __typename ... on ConfluencePage { id title webUrl } } } } }`,
      `query rippleguard_linked_pages { confluencePageLinkedConfluencePages(id: ${ari}, first: 25) { edges { node { id } } } }`
    ],
    timeoutMs
  );
  if (!res.data) return { status: 'error', items: [], detail: res.error };
  const items = collectNodes(res.data)
    .map((n) => ({ ...n, pageId: pageIdFromAri(n.id) || (n.id && NUM_RE.test(n.id) ? n.id : null) }))
    .filter((n) => n.pageId && n.pageId !== String(pageId));
  return { status: items.length ? 'ok' : 'empty', items, detail: `${items.length} linked page(s)` };
}

/** Number of Jira work items assigned to a user (workload signal). */
export async function assignedWorkload(accountId, timeoutMs = 5000) {
  const ari = lit(userAri(accountId));
  const res = await tryVariants(
    'rippleguard_workload',
    [
      `query rippleguard_workload { atlassianUserAssignedJiraWorkItems(userId: ${ari}, first: 25) { edges { node { __typename } } } }`,
      `query rippleguard_workload { atlassianUserAssignedJiraWorkItems(id: ${ari}, first: 25) { edges { node { __typename } } } }`
    ],
    timeoutMs
  );
  if (!res.data) return { status: 'error', count: null, detail: res.error };
  return { status: 'ok', count: countEdges(res.data), detail: 'assigned work items (first 25)' };
}

/**
 * The ECO work item itself - confirms the graph has indexed it.
 * Live sites reject `jiraWorkItem(id:)` ("Field 'jiraWorkItem' ... is undefined"), so this uses the
 * standard `node(id:)` lookup. If no variant works the check is reported as 'unsupported': it is an
 * optional confirmation, so it must not turn the whole enrichment into a warning.
 */
export async function workItem(cloudId, issueId, timeoutMs = 5000) {
  const ari = lit(issueAri(cloudId, issueId));
  const res = await tryVariants(
    'rippleguard_work_item',
    [
      `query rippleguard_work_item { node(id: ${ari}) { __typename id ... on JiraIssue { key summary webUrl } } }`,
      `query rippleguard_work_item { node(id: ${ari}) { __typename id } }`
    ],
    timeoutMs
  );
  if (!res.data) return { status: 'unsupported', items: [], detail: res.error };
  const node = res.data.node;
  const items = collectNodes(res.data);
  // A node with only an id still proves the graph has indexed the work item.
  if (!items.length && node?.id) items.push({ id: node.id, key: null, title: null, url: null, type: node.__typename || 'JiraIssue' });
  return { status: 'ok', items, detail: 'work item indexed' };
}

/**
 * Lists the root query fields whose names start with jiraWorkItem / atlassianUser / confluencePage,
 * so Diagnostics shows which curated fields this site really offers. Returns null if introspection is off.
 */
export async function curatedFields(timeoutMs = 5000) {
  try {
    const { data } = await graphql('query rippleguard_fields { __schema { queryType { fields { name } } } }', {}, 'rippleguard_fields', timeoutMs);
    const names = (data?.__schema?.queryType?.fields || []).map((f) => f?.name).filter((n) => typeof n === 'string');
    if (!names.length) return null;
    return names.filter((n) => /^(jiraWorkItem|atlassianUser|confluencePage)/.test(n)).sort();
  } catch {
    return null;
  }
}

/**
 * One real curated read, used by Diagnostics so a broken query shows its actual error instead of
 * looking like an empty result. Reads the work items assigned to the current user.
 */
export async function selfTest(accountId, timeoutMs = 6000) {
  if (!accountId || !ACCOUNT_RE.test(String(accountId))) return { status: 'skipped', detail: 'current user unknown' };
  const [res, fields] = await Promise.all([assignedWorkload(accountId, timeoutMs), curatedFields(timeoutMs)]);
  const avail = fields ? `; curated fields: ${fields.slice(0, 20).join(', ') || 'none matched'}` : '';
  if (fields) log('twg.curated_fields', { fields });
  if (res.status !== 'ok') return { status: 'error', detail: `${res.detail}${avail}` };
  return { status: 'ok', detail: `curated read OK: ${res.count} work item(s) assigned to you${avail}` };
}

export function pageIdFromAri(ari) {
  if (typeof ari !== 'string') return null;
  const m = ari.match(/:page\/(\d+)/);
  return m ? m[1] : null;
}

/**
 * Enrich an analysis with graph data.
 * @param {{ cloudId, issueId, pageIds: string[], accountIds: string[], mode: 'user'|'app', timeoutMs?: number }} input
 * @returns {Promise<{ status, items, detail, documents: any[], workload: Record<string, number> }>}
 */
export async function enrich({ cloudId, issueId, pageIds = [], accountIds = [], mode = 'user', timeoutMs = 6000 }) {
  const empty = { items: [], documents: [], workload: {} };
  if (mode !== 'user') return { status: 'skipped', detail: 'Teamwork Graph runs as the user only; skipped in app mode', ...empty };
  if (!cloudId || !CLOUD_ID_RE.test(cloudId)) return { status: 'skipped', detail: 'cloudId unavailable', ...empty };

  const started = Date.now();
  const p = await probe(Math.min(4000, timeoutMs));
  if (p.status !== 'ok') {
    log('twg.unavailable', { detail: p.detail });
    return { status: 'error', detail: `Teamwork Graph unavailable: ${p.detail}`, ...empty };
  }
  const left = () => Math.max(1500, timeoutMs - (Date.now() - started));
  const pages = pageIds.filter((id) => NUM_RE.test(String(id))).slice(0, 5);
  const users = accountIds.filter((id) => ACCOUNT_RE.test(String(id))).slice(0, 12);

  const [wi, linked, loads] = await Promise.all([
    issueId && NUM_RE.test(String(issueId)) ? workItem(cloudId, issueId, left()) : Promise.resolve({ status: 'skipped', items: [] }),
    mapLimitSettled(pages, 3, async (pid) => ({ pid, res: await linkedPages(cloudId, pid, left()) })),
    mapLimitSettled(users, 4, async (aid) => ({ aid, res: await assignedWorkload(aid, left()) }))
  ]);

  const documents = [];
  const seen = new Set(pages.map(String));
  for (const r of linked) {
    if (!r.ok) continue;
    for (const n of r.value.res.items) {
      if (seen.has(n.pageId)) continue;
      seen.add(n.pageId);
      documents.push({ id: n.pageId, title: n.title, url: n.url, linkedFrom: r.value.pid, source: 'teamwork-graph' });
    }
  }
  const workload = {};
  for (const r of loads) {
    if (r.ok && r.value.res.status === 'ok') workload[r.value.aid] = r.value.res.count;
  }
  const items = [
    ...documents.map((d) => ({ kind: 'document', ...d })),
    ...Object.entries(workload).map(([accountId, count]) => ({ kind: 'workload', accountId, count, source: 'teamwork-graph' })),
    ...(wi.items || []).map((n) => ({ kind: 'work-item', ...n, source: 'teamwork-graph' }))
  ];
  const linkedErrors = linked.filter((r) => !r.ok || r.value.res.status === 'error').length;
  const firstError = [ ...loads.map((r) => (!r.ok ? r.error?.message : r.value.res.status === 'error' ? r.value.res.detail : null))]
    .find(Boolean);
  const detail = [
    `work item: ${wi.status}`,
    `${documents.length} depth-2 page(s) from ${pages.length} source page(s)${linkedErrors ? ` (${linkedErrors} query error(s))` : ''}`,
    `workload for ${Object.keys(workload).length}/${users.length} user(s)`,
    firstError ? `first error: ${String(firstError).slice(0, 160)}` : null
  ].filter(Boolean).join('; ');
  const status = documents.length || Object.keys(workload).length || (wi.items || []).length ? 'ok' : 'empty';
  log('twg.enrich', { status, detail });
  return { status, items, detail, documents, workload };
}

/** Safe wrapper used by the orchestrator. */
export async function enrichSafe(input) {
  try {
    // enrich() runs several sequential query variants with a 1.5 s floor each, so it can overrun its
    // nominal timeoutMs by several seconds; enforce a hard cap so the 25 s resolver limit is respected.
    const cap = Math.max(1000, (input?.timeoutMs ?? 6000) + 500);
    return await withTimeout(enrich(input), cap, 'teamwork graph enrichment');
  } catch (err) {
    logError('twg.enrich', err);
    return { status: 'error', items: [], detail: err.message, documents: [], workload: {} };
  }
}
