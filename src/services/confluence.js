/**
 * Confluence repository: CQL search (v1), pages / spaces / footer comments (v2), permission check.
 */
import { request, route, ProductError, logError } from './http.js';
import { getSiteUrl } from './jira.js';

const get = (as, r, o) => request('confluence', as, r, { ...o, method: 'GET' });
const post = (as, r, body, o) => request('confluence', as, r, { ...o, method: 'POST', body });
const del = (as, r, o) => request('confluence', as, r, { ...o, method: 'DELETE' });

/** True when the error means "Confluence is not installed / not reachable for this app". */
export function isUnavailable(err) {
  return err instanceof ProductError && [401, 403, 404, 410].includes(err.status);
}

async function wikiBase(base) {
  if (base) return String(base).replace(/\/+$/, '');
  const site = await getSiteUrl('app');
  return site ? `${site}/wiki` : '/wiki';
}

function absolute(baseWiki, webui) {
  if (!webui) return null;
  if (/^https?:\/\//.test(webui)) return webui;
  return `${baseWiki}${webui.startsWith('/') ? '' : '/'}${webui}`;
}

/**
 * CQL search restricted to pages. Returns normalised hits.
 * [{ id, title, url, spaceKey, spaceName, lastModified, version, excerpt, labels }]
 */
export async function searchPages(as, cql, opts = {}) {
  return (await searchContent(as, cql, opts)).hits;
}

/**
 * Search page by page until `max` results. Attachments come back as a hit on the page that holds them.
 * @returns {Promise<{ hits: object[], more: boolean }>} more = the site has results beyond `max`
 */
export async function searchAll(as, cql, { max = 200, pageSize = 50, budget } = {}) {
  const hits = [];
  let cursor;
  do {
    let page;
    try {
      page = await searchContent(as, cql, { limit: Math.min(pageSize, max - hits.length), cursor, timeoutMs: budget?.(8000) });
    } catch (err) {
      if (!hits.length) throw err;
      logError('confluence.searchAll', err, { got: hits.length });
      return { hits, more: true };
    }
    hits.push(...page.hits);
    const stuck = page.cursor && page.cursor === cursor;
    cursor = stuck ? null : page.cursor;
    if (stuck) return { hits, more: true };
  } while (cursor && hits.length < max);
  return { hits, more: !!cursor };
}

async function searchContent(as, cql, { limit = 25, cursor, timeoutMs } = {}) {
  const params = new URLSearchParams({
    cql,
    limit: String(limit),
    expand: 'content.version,content.space,content.history,content.metadata.labels,content.container'
  });
  if (cursor) params.set('cursor', cursor);
  const res = await get(as, route`/wiki/rest/api/search?${params}`, { timeoutMs });
  const base = await wikiBase(res?._links?.base);
  const next = /[?&]cursor=([^&]+)/.exec(res?._links?.next || '');
  const hits = (res?.results || [])
    .filter((r) => r.content && r.content.id && ['page', 'attachment'].includes(r.content.type || 'page'))
    .map(attachmentToPage)
    .filter(Boolean)
    .map((r) => {
      const c = r.content;
      return {
        id: String(c.id),
        title: c.title || r.title || 'Untitled',
        url: absolute(base, c._links?.webui || r.url),
        spaceKey: c.space?.key || r.resultGlobalContainer?.displayUrl?.split('/').pop() || null,
        spaceName: c.space?.name || r.resultGlobalContainer?.title || null,
        lastModified: c.version?.when || r.lastModified || null,
        version: c.version?.number ?? null,
        ownerAccountId: c.history?.createdBy?.accountId || c.version?.by?.accountId || null,
        excerpt: stripHighlight(r.excerpt || ''),
        labels: (c.metadata?.labels?.results || []).map((l) => l.name),
        ...(c.attachment ? { attachment: c.attachment } : {})
      };
    });
  return { hits, cursor: next ? decodeURIComponent(next[1]) : null };
}

/** An attachment is reported on its page: that is where it is opened, and the page's permissions apply to it. */
function attachmentToPage(r) {
  const c = r.content;
  if (c.type !== 'attachment') return r;
  const id = c.container?.id || /[?&]pageId=(\d+)|\/pages\/(\d+)/.exec(c._links?.webui || r.url || '')?.slice(1).find(Boolean);
  if (!id || (c.container?.type && c.container.type !== 'page')) return null;
  return { ...r, content: { ...c, id, title: c.container?.title || 'Page with attachment', metadata: null, _links: { webui: c.container?._links?.webui || c._links?.webui }, attachment: c.title || r.title || 'attachment' } };
}

function stripHighlight(s) {
  return String(s)
    .replace(/@@@hl@@@|@@@endhl@@@/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/** GET /wiki/api/v2/pages/{id}?body-format=storage */
export async function getPage(as, id, { body = true, timeoutMs } = {}) {
  const r = body ? route`/wiki/api/v2/pages/${id}?body-format=storage` : route`/wiki/api/v2/pages/${id}`;
  const p = await get(as, r, { timeoutMs });
  const base = await wikiBase(p?._links?.base);
  return {
    id: String(p.id),
    title: p.title,
    spaceId: p.spaceId ? String(p.spaceId) : null,
    parentId: p.parentId ? String(p.parentId) : null,
    authorId: p.authorId || null,
    ownerId: p.ownerId || null,
    version: p.version?.number ?? null,
    lastModified: p.version?.createdAt || p.createdAt || null,
    storage: p.body?.storage?.value || '',
    url: absolute(base, p._links?.webui)
  };
}

/** Current version of up to 250 pages in one call. @returns {Promise<Map<string, number>>} pages the caller can't read are left out */
export async function pageVersions(as, ids, { timeoutMs } = {}) {
  const params = new URLSearchParams({ id: ids.slice(0, 250).join(','), limit: '250' });
  const res = await get(as, route`/wiki/api/v2/pages?${params}`, { timeoutMs });
  return new Map((res?.results || []).filter((p) => p.version?.number).map((p) => [String(p.id), p.version.number]));
}

export async function createPage(as, { spaceId, title, parentId, storage }) {
  const body = { spaceId: String(spaceId), status: 'current', title, body: { representation: 'storage', value: storage } };
  if (parentId) body.parentId = String(parentId);
  const p = await post(as, route`/wiki/api/v2/pages`, body);
  const base = await wikiBase(p?._links?.base);
  return { id: String(p.id), title: p.title, spaceId: String(p.spaceId || spaceId), url: absolute(base, p._links?.webui) };
}

/** Create a page; if the title is taken in the space, retry once with a suffix. */
export async function createPageUnique(as, input) {
  try {
    return await createPage(as, input);
  } catch (err) {
    if (err instanceof ProductError && (err.status === 400 || err.status === 409) && /title|already exist/i.test(err.message)) {
      const suffix = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      return createPage(as, { ...input, title: `${input.title} (${suffix})` });
    }
    throw err;
  }
}

export async function deletePage(as, id) {
  return del(as, route`/wiki/api/v2/pages/${id}`);
}

export async function addFooterComment(as, pageId, storage) {
  const c = await post(as, route`/wiki/api/v2/footer-comments`, { pageId: String(pageId), body: { representation: 'storage', value: storage } });
  return { id: String(c.id), version: c.version?.number ?? null };
}

/** v2 spaces → [{ id, key, name, type, url }] */
export async function listSpaces(as, limit = 50) {
  const res = await get(as, route`/wiki/api/v2/spaces?limit=${limit}`);
  const base = await wikiBase(res?._links?.base);
  return (res?.results || []).map((s) => ({
    id: String(s.id),
    key: s.key,
    name: s.name,
    type: s.type,
    status: s.status,
    url: absolute(base, s._links?.webui)
  }));
}

export async function getSpace(as, id) {
  const s = await get(as, route`/wiki/api/v2/spaces/${id}`);
  return { id: String(s.id), key: s.key, name: s.name, type: s.type };
}

/** asApp: may `accountId` perform `operation` ('read' | 'update') on page `id`? Errors count as "no". */
export async function canUserAccessPage(accountId, id, operation = 'read') {
  if (!accountId) return false;
  try {
    const res = await post('app', route`/wiki/rest/api/content/${id}/permission/check`, {
      subject: { type: 'user', identifier: accountId },
      operation
    });
    return !!res?.hasPermission;
  } catch (err) {
    logError('confluence.permissionCheck', err, { pageId: id, operation });
    return false;
  }
}

export const canUserReadPage = (accountId, id) => canUserAccessPage(accountId, id, 'read');
