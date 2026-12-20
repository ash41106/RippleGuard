/**
 * Post draft SOP redlines (footer comments) on affected Confluence documents. Idempotent per page version.
 */
import { buildRedline } from '../domain/index.js';
import { AppError, ErrorCodes, mapLimitSettled, log, logError } from './http.js';
import * as confluence from './confluence.js';
import { visiblePageIds } from './visibility.js';
import { getAnalysis, getRedlineMap, setRedlineMap, appendLedgerSafe } from './storage.js';

const REDLINE_KINDS = new Set(['sop', 'work-instruction', 'bom', 'test-procedure', 'spec']);

/** Pick the documents that should receive a redline. */
export function redlineCandidates(analysis, pageIds) {
  const docs = (analysis.impacts?.documents || []).filter((d) => d.id);
  if (Array.isArray(pageIds) && pageIds.length) {
    const wanted = new Set(pageIds.map(String));
    return docs.filter((d) => wanted.has(String(d.id)));
  }
  if (docs.length < 5) return docs;
  return docs.filter((d) => REDLINE_KINDS.has(d.docKind));
}

/**
 * @param {{ issueKey: string, accountId?: string, as?: 'user'|'app', pageIds?: string[] }} args
 * @returns {Promise<{ posted: any[], skipped: any[] }>}
 */
export async function postRedlines({ issueKey, accountId = null, as = 'user', pageIds }) {
  const analysis = await getAnalysis(issueKey);
  if (!analysis) throw new AppError(ErrorCodes.VALIDATION, `Run the impact analysis on ${issueKey} before posting redlines.`);
  const currentPart = analysis.parts?.current || analysis.profile?.currentPart;
  const proposedPart = analysis.parts?.proposed || analysis.profile?.proposedPart;
  if (!currentPart || !proposedPart) {
    throw new AppError(ErrorCodes.VALIDATION, 'Redlines need both a current and a proposed part. Update the ECO profile and re-run the analysis.');
  }
  if (analysis.capabilities && analysis.capabilities.confluence === false) {
    throw new AppError(ErrorCodes.PRODUCT_UNAVAILABLE, 'Confluence is not available on this site.');
  }
  const candidates = redlineCandidates(analysis, pageIds);
  const map = await getRedlineMap(issueKey);
  const posted = [];
  const skipped = [];

  // Only touch pages the requesting person may see (user mode) or edit (autopilot); never echo other titles.
  const visible = as === 'user' ? await visiblePageIds('user', candidates.map((d) => d.id)) : null;
  const results = await mapLimitSettled(candidates, 3, async (doc) => {
    if (as === 'user' && !visible.has(String(doc.id))) {
      return { skip: { pageId: doc.id, title: 'Restricted page', reason: 'You cannot view this page.' } };
    }
    if (as === 'app' && !(accountId && (await confluence.canUserAccessPage(accountId, doc.id, 'update')))) {
      return { skip: { pageId: doc.id, title: 'Restricted page', reason: 'The requesting user cannot edit this page.' } };
    }
    const page = await confluence.getPage(as, doc.id, { body: true, timeoutMs: 8000 });
    const prev = map[page.id];
    if (prev && prev.version === page.version && (prev.currentPart ?? currentPart) === currentPart && (prev.proposedPart ?? proposedPart) === proposedPart) {
      return { skip: { pageId: page.id, title: page.title, reason: `Already redlined at version ${page.version} (comment ${prev.commentId}).` } };
    }
    const redline = await buildRedline({
      storageBody: page.storage,
      currentPart,
      proposedPart,
      ecoKey: issueKey,
      ecoUrl: analysis.ecoUrl || '',
      pageTitle: page.title,
      specs: analysis.revision?.snapshot?.specs
    });
    if (!redline || !redline.count) {
      return { skip: { pageId: page.id, title: page.title, reason: `${currentPart} does not appear in the page body.` } };
    }
    const comment = await confluence.addFooterComment(as, page.id, redline.html);
    return {
      post: { pageId: page.id, title: page.title, url: page.url || doc.url, commentId: comment.id, changes: redline.count, version: page.version }
    };
  });

  results.forEach((r, i) => {
    const doc = candidates[i];
    if (!r.ok) {
      logError('redlines.page', r.error, { ecoKey: issueKey, pageId: doc.id });
      skipped.push({ pageId: doc.id, title: 'Restricted page', reason: r.error.status === 403 || r.error.status === 401 ? 'No permission to comment on this page.' : r.error.message });
    } else if (r.value.skip) skipped.push(r.value.skip);
    else posted.push(r.value.post);
  });

  if (posted.length) {
    for (const p of posted) map[p.pageId] = { commentId: p.commentId, version: p.version, currentPart, proposedPart, postedAt: new Date().toISOString() };
    await setRedlineMap(issueKey, map);
    await appendLedgerSafe(issueKey, {
      type: 'REDLINES_POSTED',
      actorAccountId: accountId,
      summary: `Posted redlines on ${posted.length} document(s) (${currentPart} → ${proposedPart})`,
      data: { currentPart, proposedPart, pages: posted.map((p) => ({ pageId: p.pageId, commentId: p.commentId, changes: p.changes, version: p.version })) }
    });
  }
  log('redlines.done', { ecoKey: issueKey, posted: posted.length, skipped: skipped.length });
  return { posted: posted.map(({ version, ...rest }) => rest), skipped };
}
