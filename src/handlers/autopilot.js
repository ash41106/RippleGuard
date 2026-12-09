/**
 * Product events and autopilot ("assign to @RippleGuard"). See docs/ARCHITECTURE.md sections 6a and 7.
 *
 * The issue trigger keeps RippleGuard current:
 *  - an approval task changes → the ECO's gate is re-evaluated (decisions logged with their signer)
 *  - a tracked ECO changes status → its part holds are released or reactivated
 *  - a tracked ECO is edited → the cached gate state is invalidated
 *  - an issue is deleted → holds are released
 *  - the autopilot label is added to an ECO → the full pipeline is queued
 */
import ResolverModule from '@forge/resolver';

// Works with both the Forge bundler (default = class) and plain Node ESM/CJS interop (default = module.exports).
const Resolver = ResolverModule.default || ResolverModule;
import { Queue } from '@forge/events';
import { adf } from '../domain/index.js';
import * as jira from '../services/jira.js';
import { isEco } from '../services/ecoProfile.js';
import { runAnalysis } from '../services/analysis.js';
import { createApprovals, evaluateGate, ecoOfApproval } from '../services/approvalsService.js';
import { postRedlines } from '../services/redlineService.js';
import { syncEcoStatus, deactivateDeletedEco } from '../services/holds.js';
import { getConfig, getEcoIndex, getGateState, setGateState, kvGet, kvSet, kvDelete } from '../services/storage.js';
import { log, logError, toErrorInfo } from '../services/http.js';
import { normalizeIssueKey, sanitizeKeyPart, statusCategoryOf } from '../services/util.js';

const QUEUE_KEY = 'rippleguard-pipeline';
const DEDUPE_MS = 2 * 60 * 1000;
/** Edits to these fields can change the ECO's content, so a cached "ready" gate can no longer be trusted. */
const MATERIAL_FIELDS = new Set(['summary', 'description', 'labels', 'issuetype']);

const splitLabels = (s) =>
  String(s || '')
    .split(/\s+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

const changedFields = (event) => (event?.changelog?.items || []).map((i) => String(i.fieldId || i.field || '').toLowerCase());

/** Was the autopilot label added by this event? */
export function labelJustAdded(event, label) {
  const want = String(label || 'rippleguard').toLowerCase();
  const isCreate = /created/.test(String(event?.eventType || '')) || (!event?.changelog && !!event?.issue);
  if (isCreate && !event?.changelog) {
    return (event?.issue?.fields?.labels || []).map((l) => String(l).toLowerCase()).includes(want);
  }
  for (const item of event?.changelog?.items || []) {
    if (String(item.field || item.fieldId).toLowerCase() !== 'labels') continue;
    if (splitLabels(item.toString).includes(want) && !splitLabels(item.fromString).includes(want)) return true;
  }
  return false;
}

/* ---------------------------------------------------------------- trigger */

/** Keep holds, gate state and the decision log in step with an issue change. Never throws. */
async function trackChange(event, issueKey, actor) {
  const eventType = String(event?.eventType || '');
  const issueId = String(event?.issue?.id || '');
  if (/deleted/.test(eventType)) {
    const ecoOfDeleted = issueId ? await ecoOfApproval(issueId) : null;
    if (ecoOfDeleted) await reevaluate(ecoOfDeleted);
    else await deactivateDeletedEco(issueKey, actor);
    return;
  }
  if (!/updated/.test(eventType) && !event?.changelog) return;
  const fields = changedFields(event);
  if (!fields.length) return;

  const approvalFor = issueId ? await ecoOfApproval(issueId) : null;
  if (approvalFor) {
    if (fields.some((f) => ['status', 'resolution', 'assignee', 'labels'].includes(f))) await reevaluate(approvalFor);
    return;
  }

  const index = await getEcoIndex(issueKey);
  if (!index) return;
  if (fields.includes('status')) {
    let status = event.issue?.fields?.status;
    if (!status?.statusCategory?.key) status = (await jira.getIssue('app', issueKey, ['status'])).fields?.status;
    if (status?.statusCategory?.key) {
      await syncEcoStatus(issueKey, { statusName: status.name || null, statusCategory: statusCategoryOf(status), actorAccountId: actor, source: 'trigger' });
    }
  }
  if (fields.some((f) => MATERIAL_FIELDS.has(f))) {
    const state = await getGateState(issueKey);
    if (state?.state === 'ready') await setGateState(issueKey, { ...state, state: 'unknown', reasons: ['The ECO was edited after the last gate check.'] });
  }
}

/** Re-evaluate an ECO's gate as the app and record what changed. */
async function reevaluate(ecoKey) {
  try {
    const gate = await evaluateGate(ecoKey, { as: 'app', timeoutMs: 8000 });
    log('trigger.gate', { ecoKey, state: gate.state });
  } catch (err) {
    logError('trigger.gate', err, { ecoKey });
    const state = await getGateState(ecoKey);
    if (state?.state === 'ready') await setGateState(ecoKey, { ...state, state: 'unknown', reasons: ['An approval changed and the gate could not be re-checked.'] });
  }
}

export async function issueTrigger(event, context) {
  try {
    log('trigger.event', { type: event?.eventType || null, issueKey: event?.issue?.key || null });
    const issueKey = normalizeIssueKey(event?.issue?.key);
    if (!issueKey || event?.selfGenerated) return;
    const actor = event.atlassianId || event.user?.accountId || null;

    try {
      await trackChange(event, issueKey, actor);
    } catch (err) {
      logError('trigger.track', err, { issueKey });
    }

    if (/deleted/.test(String(event?.eventType || ''))) return;
    const config = await getConfig();
    const fields = event.issue.fields || {};
    const labels = (fields.labels || []).map((l) => String(l).toLowerCase());
    if (labels.includes(String(config.approvalLabel).toLowerCase())) return; // our own approval tasks
    if (fields.issuetype?.subtask) return;
    if (!labelJustAdded(event, config.autopilotLabel)) return;

    const appId = await jira.getAppAccountId();
    if (!actor || (appId && actor === appId)) return; // loop safety: ignore app-originated events

    const issue = fields.summary !== undefined ? { key: issueKey, fields } : await jira.getIssue('app', issueKey, ['summary', 'labels', 'issuetype']);
    if (!isEco(issue, config)) return;

    const dedupeKey = `autopilot:${sanitizeKeyPart(issueKey)}`;
    const last = await kvGet(dedupeKey);
    if (last && Date.now() - last.at < DEDUPE_MS) {
      log('autopilot.dedupe', { issueKey });
      return;
    }
    await kvSet(dedupeKey, { at: Date.now(), accountId: actor });
    const queue = new Queue({ key: QUEUE_KEY });
    const { jobId } = await queue.push({ body: { issueKey, accountId: actor, cloudId: context?.cloudId || null, queuedAt: new Date().toISOString() } });
    log('autopilot.queued', { issueKey, jobId });
  } catch (err) {
    logError('autopilot.trigger', err, { issueKey: event?.issue?.key });
  }
}

/* --------------------------------------------------------------- consumer */

function summaryComment({ analysis, approvals, redlines, errors, siteUrl, issueKey }) {
  const blocks = [];
  blocks.push(adf.h(3, 'RippleGuard autopilot: impact analysis complete'));
  if (analysis) {
    const conflicts = analysis.impacts?.conflicts || [];
    if (conflicts.length) {
      blocks.push(
        adf.panel(
          'warning',
          adf.p(adf.strong('Conflicting ECOs on the same part: '), ...conflicts.flatMap((c, i) => [i ? ', ' : '', adf.link(c.key, c.url)]), '. Resolve before release.')
        )
      );
    }
    const parts = analysis.parts?.current ? `${analysis.parts.current}${analysis.parts.proposed ? ` → ${analysis.parts.proposed}` : ''}` : 'part not identified';
    blocks.push(
      adf.p(
        adf.strong(`Risk ${analysis.risk?.score}/100 (${analysis.risk?.band})`),
        ` · Class ${analysis.classification?.changeClass} · ${parts} · estimated delay ${analysis.delay?.days} day(s)`
      )
    );
    const factors = (analysis.risk?.factors || []).slice().sort((a, b) => b.points - a.points).slice(0, 3);
    if (factors.length) blocks.push(adf.p(adf.strong('Top risk factors')), adf.bullets(factors.map((f) => `${f.label} (+${f.points})`)));
    const docs = analysis.impacts?.documents || [];
    const tickets = analysis.impacts?.tickets || [];
    // The comment is visible to everyone who can see the ECO, so it gives counts, not titles gathered for one user.
    blocks.push(adf.p(adf.strong('Blast radius: '), `${docs.length} document(s), ${tickets.length} open ticket(s), ${conflicts.length} conflicting ECO(s).`));
    const depts = (analysis.departments || []).filter((d) => d.required);
    if (depts.length) blocks.push(adf.p(adf.strong('Required departments')), adf.bullets(depts.map((d) => `${d.label}${d.approver?.displayName ? ` → ${d.approver.displayName}` : ''}`)));
  }
  if (approvals) {
    const created = approvals.created || [];
    blocks.push(
      adf.p(
        adf.strong('Approvals: '),
        created.length ? `${created.length} created (` : 'none created',
        ...created.flatMap((a, i) => [i ? ', ' : '', adf.link(`${a.departmentLabel} ${a.key}`, a.url)]),
        created.length ? ')' : '',
        approvals.existing?.length ? `; ${approvals.existing.length} already existed` : '',
        `. Release gate: ${String(approvals.gate?.state || 'unknown').toUpperCase()}.`
      )
    );
  }
  if (redlines) {
    const posted = redlines.posted || [];
    blocks.push(adf.p(adf.strong('SOP redlines: '), `${posted.length} posted, ${(redlines.skipped || []).length} skipped. See the Redlines tab.`));
  }
  if (errors.length) blocks.push(adf.panel('note', adf.p(adf.strong('Some steps did not complete: ')), adf.bullets(errors)));
  blocks.push(adf.p('Open the ', adf.link('RippleGuard Impact Radar', `${siteUrl}/browse/${issueKey}`), ' panel for the graph, disposition and compliance mapping, filtered to what you can see.'));
  return adf.doc(...blocks);
}

/** Does the user who triggered the autopilot hold the permissions the pipeline is about to exercise for them? */
async function initiatorPermissions(accountId, issueKey) {
  const issue = await jira.getIssue('app', issueKey, ['project']);
  const project = issue.fields?.project || {};
  return jira.userProjectPermissions(accountId, project, ['CREATE_ISSUES', 'ADD_COMMENTS']);
}

async function runPipeline(body) {
  const issueKey = normalizeIssueKey(body?.issueKey);
  const accountId = body?.accountId || null;
  if (!issueKey || !accountId) {
    log('autopilot.skip', { reason: 'missing issueKey/accountId' });
    return;
  }
  const started = Date.now();
  const errors = [];
  let analysis = null;
  let approvals = null;
  let redlines = null;
  try {
    analysis = await runAnalysis({ issueKey, accountId, mode: 'app', cloudId: body.cloudId || null, force: true });
  } catch (err) {
    const info = toErrorInfo(err);
    logError('autopilot.analysis', err, { issueKey });
    if (info.code === 'FORBIDDEN' || info.code === 'NOT_FOUND') return; // never reveal anything to a user without access
    errors.push(`Analysis failed: ${info.message}`);
  }
  const permissions = await initiatorPermissions(accountId, issueKey).catch((err) => {
    logError('autopilot.permissions', err, { issueKey });
    return {};
  });
  if (analysis) {
    if (!permissions.CREATE_ISSUES) errors.push('Approvals were not created: you do not have permission to create work items in this project.');
    else {
      try {
        approvals = await createApprovals({ issueKey, accountId, as: 'app' });
        for (const w of approvals.warnings || []) errors.push(w);
      } catch (err) {
        logError('autopilot.approvals', err, { issueKey });
        errors.push(`Approvals: ${toErrorInfo(err).message}`);
      }
    }
    if (analysis.parts?.current && analysis.parts?.proposed && (analysis.impacts?.documents || []).length) {
      try {
        redlines = await postRedlines({ issueKey, accountId, as: 'app' });
      } catch (err) {
        logError('autopilot.redlines', err, { issueKey });
        errors.push(`Redlines: ${toErrorInfo(err).message}`);
      }
    }
  }
  try {
    if (permissions.ADD_COMMENTS) {
      const siteUrl = await jira.getSiteUrl('app');
      await jira.addComment('app', issueKey, summaryComment({ analysis, approvals, redlines, errors, siteUrl, issueKey }));
    } else log('autopilot.noComment', { issueKey });
  } catch (err) {
    logError('autopilot.comment', err, { issueKey });
  }
  await kvDelete(`autopilot:${sanitizeKeyPart(issueKey)}`);
  log('autopilot.done', { issueKey, ms: Date.now() - started, errors: errors.length });
}

const consumer = new Resolver();
consumer.define('run-pipeline', async ({ payload }) => {
  try {
    await runPipeline(payload?.body && payload.body.issueKey ? payload.body : payload);
  } catch (err) {
    logError('autopilot.consumer', err);
  }
});

export const pipelineConsumer = consumer.getDefinitions();
