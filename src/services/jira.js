/**
 * Jira Platform REST v3 repository. Every function takes `as` ('user' | 'app') first.
 */
import { request, route, ProductError, mapLimit, log, logError } from './http.js';
import { kvGet, kvSet, cacheGet, cacheSet } from './storage.js';
import { chunk, unique } from './util.js';

const get = (as, r, o) => request('jira', as, r, { ...o, method: 'GET' });
const post = (as, r, body, o) => request('jira', as, r, { ...o, method: 'POST', body });
const put = (as, r, body, o) => request('jira', as, r, { ...o, method: 'PUT', body });
const del = (as, r, o) => request('jira', as, r, { ...o, method: 'DELETE' });

export const ISSUE_FIELDS = ['summary', 'description', 'labels', 'issuetype', 'status', 'project', 'assignee', 'reporter', 'created', 'updated', 'parent', 'duedate', 'priority'];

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
