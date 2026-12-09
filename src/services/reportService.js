/**
 * Publish an audit-ready ECO report to Confluence and link it from the ECO.
 */
import { buildAuditReport, mapCompliance } from '../domain/index.js';
import { AppError, ErrorCodes, log, logError } from './http.js';
import * as jira from './jira.js';
import * as confluence from './confluence.js';
import { listApprovals } from './approvalsService.js';
import { redactAnalysisForViewer } from './visibility.js';
import { getConfig, getAnalysis, getLedgerWithVerification, appendLedgerSafe, addReport } from './storage.js';
import { stamp } from './util.js';

async function resolveSpaceId(as, analysis, spaceId) {
  if (spaceId) {
    const s = await confluence.getSpace(as, spaceId);
    return s.id;
  }
  const docs = (analysis.impacts?.documents || []).filter((d) => d.depth === 1);
  const withSpace = docs.find((d) => d.spaceId);
  if (withSpace) return withSpace.spaceId;
  for (const d of docs.slice(0, 3)) {
    try {
      const p = await confluence.getPage(as, d.id, { body: false });
      if (p.spaceId) return p.spaceId;
    } catch (err) {
      logError('report.pageSpace', err, { pageId: d.id });
    }
  }
  const spaces = await confluence.listSpaces(as, 25);
  const pick = spaces.find((s) => s.type === 'global' && s.status !== 'archived') || spaces[0];
  if (!pick) throw new AppError(ErrorCodes.VALIDATION, 'No Confluence space is available for the report. Choose a space you can create pages in.');
  return pick.id;
}

/**
 * @param {{ issueKey: string, accountId?: string, spaceId?: string, as?: 'user'|'app' }} args
 * @returns {Promise<{ pageId, url, title, spaceId }>}
 */
export async function publishReport({ issueKey, accountId = null, spaceId = null, as = 'user' }) {
  const analysis = await getAnalysis(issueKey);
  if (!analysis) throw new AppError(ErrorCodes.VALIDATION, `Run the impact analysis on ${issueKey} before publishing a report.`);
  const config = await getConfig();
  const [{ events, verification }, approvals, siteUrl] = await Promise.all([
    getLedgerWithVerification(issueKey),
    listApprovals(as, issueKey, config).catch((err) => {
      logError('report.approvals', err);
      return [];
    }),
    jira.getSiteUrl(as)
  ]);
  let targetSpace;
  try {
    targetSpace = await resolveSpaceId(as, analysis, spaceId);
  } catch (err) {
    if (confluence.isUnavailable(err)) throw new AppError(ErrorCodes.PRODUCT_UNAVAILABLE, 'Confluence is not available, or you cannot access the chosen space.');
    throw err;
  }
  // Evidence moves on after the analysis was stored (redlines, release); recompute the clause matrix from the live ledger.
  const types = new Set((events || []).map((e) => e.type));
  const priorEvidence = new Set((analysis.compliance || []).flatMap((r) => r.evidence || []));
  let liveCompliance = analysis.compliance;
  try {
    liveCompliance = mapCompliance(analysis.profile, analysis.classification, {
      analyzed: true,
      approvalsCreated: types.has('APPROVALS_CREATED'),
      approvalsComplete: types.has('GATE_PASSED') || priorEvidence.has('All required department approvals complete'),
      redlinesPosted: types.has('REDLINES_POSTED'),
      reportPublished: true
    });
  } catch (err) {
    logError('report.compliance', err);
  }
  // The report is readable by whoever can open the page: include only what the publisher can see.
  const { analysis: shown, restricted } = await redactAnalysisForViewer({ ...analysis, compliance: liveCompliance }, { as });
  if (restricted) {
    shown.warnings = [...(shown.warnings || []), `${restricted.documents + restricted.tickets + restricted.conflicts} item(s) were withheld from this report because the publisher cannot view them.`];
  }
  const built = await buildAuditReport({ analysis: shown, ledger: events, verification, approvals, siteUrl });
  const title = `ECO Audit Report — ${issueKey} — ${stamp()}`;
  const page = await confluence.createPageUnique(as, { spaceId: targetSpace, title, storage: built.storageBody });

  try {
    await jira.createRemoteLink(as, issueKey, {
      globalId: `rippleguard-report-${page.id}`,
      url: page.url,
      title: page.title,
      summary: 'RippleGuard ECO audit report',
      iconUrl: siteUrl ? `${siteUrl}/wiki/favicon.ico` : undefined
    });
  } catch (err) {
    logError('report.remoteLink', err, { issueKey });
  }
  await addReport(issueKey, { pageId: page.id, url: page.url, title: page.title, at: new Date().toISOString() });
  await appendLedgerSafe(issueKey, {
    type: 'REPORT_PUBLISHED',
    actorAccountId: accountId,
    summary: `Published audit report "${page.title}"`,
    data: { pageId: page.id, spaceId: page.spaceId, url: page.url, ledgerHeadHash: verification?.headHash || null, ledgerValid: !!verification?.valid }
  });
  log('report.published', { issueKey, pageId: page.id });
  return { pageId: page.id, url: page.url, title: page.title, spaceId: page.spaceId };
}
