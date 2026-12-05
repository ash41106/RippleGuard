/**
 * Jira Service Management repository (service desks, request types, customer requests).
 */
import { request, route, ProductError, log } from './http.js';

const get = (as, r, o) => request('jira', as, r, { ...o, method: 'GET' });
const post = (as, r, body, o) => request('jira', as, r, { ...o, method: 'POST', body });

/** True when the error means JSM is not installed / not licensed. */
export function isUnavailable(err) {
  return err instanceof ProductError && [401, 403, 404].includes(err.status);
}

/** → [{ id, projectId, projectKey, projectName }] */
export async function listServiceDesks(as, limit = 50) {
  const res = await get(as, route`/rest/servicedeskapi/servicedesk?limit=${limit}`, { headers: { 'X-ExperimentalApi': 'opt-in' } });
  return (res?.values || []).map((sd) => ({
    id: String(sd.id),
    projectId: String(sd.projectId),
    projectKey: sd.projectKey,
    projectName: sd.projectName
  }));
}

/** → [{ id, name, description }] */
export async function listRequestTypes(as, serviceDeskId, limit = 50) {
  const res = await get(as, route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?limit=${limit}`);
  return (res?.values || []).map((rt) => ({ id: String(rt.id), name: rt.name, description: rt.description || '' }));
}

/** Prefer a procurement-ish request type; fall back to a general one, then the first. */
export function pickSupplierRequestType(types) {
  const prefs = [/purchase|procure|supplier|vendor|order/i, /general|request|question|support|service/i];
  for (const re of prefs) {
    const t = (types || []).find((x) => re.test(x.name));
    if (t) return t;
  }
  return (types || [])[0] || null;
}

/**
 * Create a customer request. If the request type has no `description` field, retries with summary only.
 * → { issueKey, issueId, url }
 */
export async function createRequest(as, { serviceDeskId, requestTypeId, summary, description }) {
  const attempt = (fields) => post(as, route`/rest/servicedeskapi/request`, { serviceDeskId: String(serviceDeskId), requestTypeId: String(requestTypeId), requestFieldValues: fields });
  let res;
  try {
    res = await attempt({ summary, description });
  } catch (err) {
    if (!(err instanceof ProductError) || err.status !== 400 || !description) throw err;
    log('jsm.createRequest.retry', { reason: err.message });
    res = await attempt({ summary });
  }
  return { issueKey: res.issueKey, issueId: String(res.issueId), url: res._links?.web || res._links?.agent || null };
}
