/**
 * Jira Platform REST v3 repository. Every function takes `as` ('user' | 'app') first.
 */
import { request, route, ProductError, mapLimit, mapLimitSettled, log, logError } from './http.js';
import { kvGet, kvSet, cacheGet, cacheSet } from './storage.js';
import { chunk, unique } from './util.js';

const get = (as, r, o) => request('jira', as, r, { ...o, method: 'GET' });
const post = (as, r, body, o) => request('jira', as, r, { ...o, method: 'POST', body });
const put = (as, r, body, o) => request('jira', as, r, { ...o, method: 'PUT', body });
const del = (as, r, o) => request('jira', as, r, { ...o, method: 'DELETE' });

export const ISSUE_FIELDS = ['summary', 'description', 'labels', 'issuetype', 'status', 'project', 'assignee', 'reporter', 'creator', 'created', 'updated', 'parent', 'duedate', 'priority'];

/** Endpoint missing on this site / API version: callers fall back to an older equivalent. */
const unsupported = (err) => err instanceof ProductError && [404, 405, 501].includes(err.status);

/* ------------------------------------------------------------------ search */

/**
 * POST /rest/api/3/search/jql. Follows nextPageToken until `max` issues are collected.
 * @returns {Promise<any[]>} issues
 */
export async function searchJql(as, jql, { fields = ['summary', 'status'], max = 50, pageSize = 50, timeoutMs } = {}) {
  const issues = [];
  let nextPageToken;
  do {
    const body = { jql, fields, maxResults: Math.min(pageSize, max - issues.length) };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await post(as, route`/rest/api/3/search/jql`, body, { timeoutMs });
    issues.push(...(res?.issues || []));
    nextPageToken = res?.nextPageToken;
  } while (nextPageToken && issues.length < max);
  return issues;
}

/** Approximate count of issues matching a JQL (cheap). Returns null on failure. */
export async function countJql(as, jql, { timeoutMs = 5000 } = {}) {
  try {
    const res = await post(as, route`/rest/api/3/search/approximate-count`, { jql }, { timeoutMs, retries: 0 });
    return typeof res?.count === 'number' ? res.count : null;
  } catch (err) {
    logError('jira.countJql', err);
    return null;
  }
}

/* ------------------------------------------------------------------ issues */

export async function getIssue(as, key, fields = ISSUE_FIELDS) {
  const params = new URLSearchParams({ fields: fields.join(',') });
  return get(as, route`/rest/api/3/issue/${key}?${params}`);
}

/**
 * Fetch many issues at once with POST /rest/api/3/issue/bulkfetch (100 per call). Issues that don't exist
 * or that the caller can't see are simply absent, so one bad key never fails the batch. Falls back to
 * bounded per-issue GETs where the endpoint is unavailable.
 * @returns {Promise<{ issues: any[], missing: string[], unknown: string[] }>} `missing` = confirmed not visible
 *   (or not existing) for this caller; `unknown` = could not be checked (errors, limits). Callers must decide
 *   which way `unknown` fails.
 */
export async function bulkFetchIssues(as, idsOrKeys, fields = ['summary', 'status'], { timeoutMs, fallbackLimit = 25 } = {}) {
  const list = unique((idsOrKeys || []).map((x) => String(x).trim()).filter(Boolean));
  const issues = [];
  const found = new Set();
  const retriable = new Set();
  const note = (i) => {
    issues.push(i);
    found.add(String(i.key));
    found.add(String(i.id));
  };
  if (!list.length) return { issues, missing: [], unknown: [] };
  try {
    for (const part of chunk(list, 100)) {
      const res = await post(as, route`/rest/api/3/issue/bulkfetch`, { issueIdsOrKeys: part, fields }, { timeoutMs });
      for (const i of res?.issues || []) note(i);
      for (const e of res?.issueErrors || []) {
        const id = String(e?.issueIdOrKey ?? e?.id ?? e?.issueId ?? '');
        if (id) retriable.add(id);
      }
    }
    return {
      issues,
      missing: list.filter((k) => !found.has(k) && !retriable.has(k)),
      unknown: list.filter((k) => !found.has(k) && retriable.has(k))
    };
  } catch (err) {
    if (!unsupported(err)) throw err;
    logError('jira.bulkfetch.unavailable', err);
  }
  const missing = [];
  const unknown = list.slice(fallbackLimit);
  const results = await mapLimitSettled(list.slice(0, fallbackLimit), 5, (k) => getIssue(as, k, fields));
  results.forEach((r, i) => {
    const k = list[i];
    if (r.ok && r.value?.key) note(r.value);
    else if (!r.ok && r.error instanceof ProductError && [403, 404].includes(r.error.status)) missing.push(k);
    else unknown.push(k);
  });
  return { issues, missing, unknown };
}

function latestStatusChange(histories) {
  let best = null;
  for (const h of histories || []) {
    const item = (h?.items || []).find((it) => String(it?.fieldId || it?.field || '').toLowerCase() === 'status');
    if (!item) continue;
    const at = h.created || null;
    if (!best || (at && (!best.at || Date.parse(at) >= Date.parse(best.at)))) {
      best = {
        accountId: h.author?.accountId || null,
        displayName: h.author?.displayName || null,
        accountType: h.author?.accountType || null,
        at,
        to: item.to != null ? String(item.to) : null,
        toString: item.toString ?? null
      };
    }
  }
  return best;
}

/**
 * Who moved each issue into its current status: the author of its most recent status change.
 * Uses POST /rest/api/3/changelog/bulkfetch (status field only), falling back to per-issue changelogs.
 * @param {Array<{id: string, key: string}>} issues
 * @returns {Promise<Map<string, object|null>>} keyed by issue id. null = no status change recorded;
 *   an id that is absent from the map could not be read.
 */
export async function lastStatusChanges(as, issues, { timeoutMs } = {}) {
  const list = (issues || []).filter((i) => i && (i.id || i.key));
  const out = new Map();
  if (!list.length) return out;
  try {
    const ids = list.map((i) => String(i.id || i.key));
    const byIssue = new Map();
    let nextPageToken;
    let pages = 0;
    do {
      const body = { issueIdsOrKeys: ids, fieldIds: ['status'], maxResults: 1000 };
      if (nextPageToken) body.nextPageToken = nextPageToken;
      const res = await post(as, route`/rest/api/3/changelog/bulkfetch`, body, { timeoutMs });
      for (const log of res?.issueChangeLogs || []) {
        const id = String(log.issueId);
        byIssue.set(id, [...(byIssue.get(id) || []), ...(log.changeHistories || [])]);
      }
      nextPageToken = res?.nextPageToken;
    } while (nextPageToken && ++pages < 5);
    for (const i of list) out.set(String(i.id), latestStatusChange(byIssue.get(String(i.id)) || []));
    return out;
  } catch (err) {
    if (!unsupported(err)) throw err;
    logError('jira.changelogBulk.unavailable', err);
  }
  await mapLimit(list.slice(0, 25), 5, async (i) => {
    try {
      const key = i.key || i.id;
      const first = await get(as, route`/rest/api/3/issue/${key}/changelog?maxResults=100`, { timeoutMs });
      let values = first?.values || [];
      if (first && first.isLast === false && Number(first.total) > values.length) {
        const startAt = String(Math.max(0, Number(first.total) - 100));
        const last = await get(as, route`/rest/api/3/issue/${key}/changelog?startAt=${startAt}&maxResults=100`, { timeoutMs });
        values = last?.values || values;
      }
      out.set(String(i.id), latestStatusChange(values));
    } catch (e) {
      logError('jira.changelog', e, { key: i.key });
    }
  });
  return out;
}

/** Changelog entries of one issue that touched the given fields. */
export async function fieldChanges(as, issue, fieldIds, { timeoutMs } = {}) {
  const out = [];
  let nextPageToken;
  let pages = 0;
  do {
    const body = { issueIdsOrKeys: [String(issue.id || issue.key)], fieldIds, maxResults: 1000 };
    if (nextPageToken) body.nextPageToken = nextPageToken;
    const res = await post(as, route`/rest/api/3/changelog/bulkfetch`, body, { timeoutMs });
    for (const log of res?.issueChangeLogs || []) out.push(...(log.changeHistories || []));
    nextPageToken = res?.nextPageToken;
  } while (nextPageToken && ++pages < 5);
  return out;
}

/** Add labels without touching the others (PUT issue with an update operation). */
export async function addLabels(as, key, labels) {
  return put(as, route`/rest/api/3/issue/${key}`, { update: { labels: labels.map((l) => ({ add: l })) } });
}

export async function createIssue(as, fields) {
  return post(as, route`/rest/api/3/issue`, { fields });
}

/**
 * Create an issue, dropping optional fields that the project's create screen rejects
 * (e.g. duedate, assignee, labels, description on minimal screens). One retry per dropped batch.
 */
export async function createIssueResilient(as, fields, droppable = ['duedate', 'assignee', 'labels', 'description', 'priority']) {
  let current = { ...fields };
  const dropped = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await createIssue(as, current);
      return { ...res, dropped };
    } catch (err) {
      if (!(err instanceof ProductError) || err.status !== 400) throw err;
      const errs = (err.body && err.body.errors) || {};
      const bad = Object.keys(errs).filter((f) => droppable.includes(f) && f in current);
      if (!bad.length) throw err;
      for (const f of bad) {
        delete current[f];
        dropped.push(f);
      }
      log('jira.createIssue.retry', { dropped: bad });
    }
  }
  throw new Error('Issue creation failed after removing optional fields');
}

export async function updateIssue(as, key, fields) {
  return put(as, route`/rest/api/3/issue/${key}`, { fields });
}

export async function deleteIssue(as, key) {
  return del(as, route`/rest/api/3/issue/${key}?deleteSubtasks=true`);
}

export async function addComment(as, key, adfBody) {
  return post(as, route`/rest/api/3/issue/${key}/comment`, { body: adfBody });
}

/* -------------------------------------------------------------- properties */

export async function getIssueProperty(as, key, propertyKey) {
  const res = await request('jira', as, route`/rest/api/3/issue/${key}/properties/${propertyKey}`, { allowStatuses: [404] });
  if (res.status === 404) return null;
  return res.body?.value ?? null;
}

export async function setIssueProperty(as, key, propertyKey, value) {
  return put(as, route`/rest/api/3/issue/${key}/properties/${propertyKey}`, value);
}

/* ------------------------------------------------------------ remote links */

export async function getRemoteLinks(as, key) {
  const res = await get(as, route`/rest/api/3/issue/${key}/remotelink`);
  return Array.isArray(res) ? res : [];
}

export async function createRemoteLink(as, key, { globalId, url, title, summary, iconUrl }) {
  const body = { object: { url, title } };
  if (globalId) body.globalId = globalId;
  if (summary) body.object.summary = summary;
  if (iconUrl) body.object.icon = { url16x16: iconUrl, title: 'Confluence' };
  return post(as, route`/rest/api/3/issue/${key}/remotelink`, body);
}

/* ------------------------------------------------------------- issue links */

export async function getIssueLinkTypes(as) {
  const res = await get(as, route`/rest/api/3/issueLinkType`);
  return res?.issueLinkTypes || [];
}

/** Link two issues with the first available of the preferred link types. Returns the type name used. */
export async function linkIssues(as, inwardKey, outwardKey, preferred = ['Relates', 'Blocks']) {
  const types = await getIssueLinkTypes(as);
  const pick =
    preferred.map((p) => types.find((t) => t.name.toLowerCase() === p.toLowerCase())).find(Boolean) || types[0];
  if (!pick) throw new ProductError({ product: 'jira', method: 'POST', path: '/rest/api/3/issueLink', status: 400, message: 'No issue link types are configured' });
  await post(as, route`/rest/api/3/issueLink`, { type: { name: pick.name }, inwardIssue: { key: inwardKey }, outwardIssue: { key: outwardKey } });
  return pick.name;
}

/* ------------------------------------------------------- projects & types */

export async function getProject(as, keyOrId) {
  return get(as, route`/rest/api/3/project/${keyOrId}`);
}

export async function listProjects(as, max = 100) {
  const out = [];
  let startAt = 0;
  while (out.length < max) {
    const params = new URLSearchParams({ expand: 'issueTypes', maxResults: '50', startAt: String(startAt) });
    const res = await get(as, route`/rest/api/3/project/search?${params}`);
    const values = res?.values || [];
    out.push(...values);
    if (res?.isLast !== false || !values.length) break;
    startAt += values.length;
  }
  return out.slice(0, max);
}

/** Issue types the caller can create in a project (create-meta). */
export async function getCreatableIssueTypes(as, projectKey) {
  const res = await get(as, route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=100`);
  return res?.issueTypes || res?.values || [];
}

/** Pick a standard (non-subtask) issue type, preferring Task, then Story, then anything else not epic. */
export function pickStandardType(types, prefer = ['Task', 'Story']) {
  const std = (types || []).filter((t) => !t.subtask);
  for (const name of prefer) {
    const t = std.find((x) => String(x.name).toLowerCase() === name.toLowerCase());
    if (t) return t;
  }
  return std.find((t) => !/epic/i.test(t.name) && t.hierarchyLevel !== 1) || std[0] || null;
}

export async function getStatus(as, idOrName) {
  return get(as, route`/rest/api/3/status/${idOrName}`);
}

/** `{ id, name, category: 'new'|'indeterminate'|'done'|null }` for a status id, cached for 6 hours. */
export async function getStatusInfo(as, id, { timeoutMs } = {}) {
  const cacheKey = `status:${id}`;
  const cached = await cacheGet(cacheKey).catch(() => null);
  if (cached?.name) return cached;
  const s = await get(as, route`/rest/api/3/status/${String(id)}`, { timeoutMs });
  const info = { id: String(s?.id ?? id), name: s?.name || null, category: s?.statusCategory?.key || null };
  if (info.name) await cacheSet(cacheKey, info, 6 * 3600_000).catch(() => {});
  return info;
}

/* ------------------------------------------------------------------- users */

export async function getUser(as, accountId) {
  return get(as, route`/rest/api/3/user?accountId=${accountId}`);
}

export async function searchUsers(as, query, max = 20) {
  const res = await get(as, route`/rest/api/3/user/search?query=${query}&maxResults=${max}`);
  return (Array.isArray(res) ? res : []).filter((u) => u.accountType === 'atlassian' && u.active !== false);
}

/** Resolve display names for many account ids (cached 1h in KVS). */
export async function resolveUserNames(as, accountIds) {
  const ids = unique(accountIds).slice(0, 40);
  const out = {};
  // Bounded concurrency: up to 40 parallel user lookups would trip Jira rate limiting (429).
  await mapLimit(ids, 6, async (id) => {
    try {
      const cached = await cacheGet(`user:${id}`);
      if (cached) {
        out[id] = cached;
        return;
      }
      const u = await getUser(as, id);
      const value = { displayName: u?.displayName || null, avatarUrl: u?.avatarUrls?.['48x48'] || null };
      out[id] = value;
      await cacheSet(`user:${id}`, value, 3600_000);
    } catch (err) {
      logError('jira.resolveUser', err, { accountId: id });
      out[id] = { displayName: null, avatarUrl: null };
    }
  });
  return out;
}

export async function getMyself(as) {
  return get(as, route`/rest/api/3/myself`);
}

/* ------------------------------------------------------------- permissions */

/** True when the caller holds ADMINISTER (Jira admin). */
export async function isJiraAdmin() {
  try {
    const res = await get('user', route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    return !!res?.permissions?.ADMINISTER?.havePermission;
  } catch (err) {
    logError('jira.isAdmin', err);
    return false;
  }
}

/** Ids of issues (numeric strings) that `accountId` may browse. asApp. */
/**
 * Return the subset of issue ids the given user may browse (asApp, fail-closed).
 * Primary: bulk `POST /rest/api/3/permissions/check`. Jira may refuse checking another
 * user's permissions for some app configurations, so on failure fall back to a per-issue
 * `GET /rest/api/3/user/permission/search` (needs the issue key → pass `keyById`).
 * Anything that cannot be verified is treated as NOT visible.
 * @param {string} accountId
 * @param {Array<string|number>} issueIds
 * @param {Record<string,string>} [keyById] map of issue id → issue key (enables fallback)
 */
export async function filterBrowsableIssueIds(accountId, issueIds, keyById = {}) {
  const ids = unique((issueIds || []).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0));
  const allowed = new Set();
  if (!accountId || !ids.length) return allowed;
  try {
    for (const part of chunk(ids, 900)) {
      const res = await post('app', route`/rest/api/3/permissions/check`, {
        accountId,
        projectPermissions: [{ issues: part, permissions: ['BROWSE_PROJECTS'] }]
      });
      for (const pp of res?.projectPermissions || []) {
        if (pp.permission === 'BROWSE_PROJECTS') for (const id of pp.issues || []) allowed.add(String(id));
      }
    }
    return allowed;
  } catch (err) {
    logError('jira.permissionsCheck.bulk', err, { count: ids.length });
  }
  const checkable = ids.map((id) => ({ id: String(id), key: keyById[String(id)] })).filter((x) => x.key).slice(0, 30);
  await mapLimit(checkable, 5, async ({ id, key }) => {
    try {
      const users = await get('app', route`/rest/api/3/user/permission/search?accountId=${accountId}&permissions=BROWSE_PROJECTS&issueKey=${key}&maxResults=1`);
      if (Array.isArray(users) && users.some((u) => u?.accountId === accountId)) allowed.add(id);
    } catch (e) {
      logError('jira.permissionsCheck.single', e, { key });
    }
  });
  return allowed;
}

/**
 * Project permissions another user holds, checked as the app (fail-closed: anything that cannot be
 * verified is reported as not granted).
 * @param {string} accountId
 * @param {{ id?: string|number, key?: string }} project
 * @param {string[]} permissions e.g. ['CREATE_ISSUES', 'ADD_COMMENTS']
 * @returns {Promise<Record<string, boolean>>}
 */
export async function userProjectPermissions(accountId, project, permissions) {
  const result = Object.fromEntries(permissions.map((p) => [p, false]));
  if (!accountId || (!project?.id && !project?.key)) return result;
  if (project.id && Number.isFinite(Number(project.id))) {
    try {
      const res = await post('app', route`/rest/api/3/permissions/check`, {
        accountId,
        projectPermissions: [{ permissions, projects: [Number(project.id)] }]
      });
      for (const pp of res?.projectPermissions || []) {
        if (pp.permission in result && (pp.projects || []).map(String).includes(String(project.id))) result[pp.permission] = true;
      }
      return result;
    } catch (err) {
      logError('jira.projectPermissions.bulk', err);
    }
  }
  if (!project.key) return result;
  await mapLimit(permissions, 3, async (perm) => {
    try {
      const users = await get('app', route`/rest/api/3/user/permission/search?accountId=${accountId}&permissions=${perm}&projectKey=${project.key}&maxResults=1`);
      result[perm] = Array.isArray(users) && users.some((u) => u?.accountId === accountId);
    } catch (e) {
      logError('jira.projectPermissions.single', e, { perm });
    }
  });
  return result;
}

/* ---------------------------------------------------------------- site url */

/** Site base URL (https://x.atlassian.net). Cached in KVS `siteUrl`. */
export async function getSiteUrl(as = 'app') {
  const cached = await kvGet('siteUrl');
  if (cached) return cached;
  try {
    const info = await get(as, route`/rest/api/3/serverInfo`);
    const base = String(info?.baseUrl || '').replace(/\/+$/, '');
    if (base) await kvSet('siteUrl', base);
    return base;
  } catch (err) {
    logError('jira.serverInfo', err);
    return '';
  }
}

export const issueUrl = (siteUrl, key) => (siteUrl ? `${siteUrl}/browse/${key}` : `/browse/${key}`);

/** Account id of the app user (cached) - used for loop protection. */
export async function getAppAccountId() {
  const cached = await kvGet('appAccountId');
  if (cached) return cached;
  try {
    const me = await getMyself('app');
    if (me?.accountId) await kvSet('appAccountId', me.accountId);
    return me?.accountId || null;
  } catch (err) {
    logError('jira.appAccountId', err);
    return null;
  }
}
