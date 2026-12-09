/**
 * Regression tests for the defects found in the pre-submission audit.
 */
import { installFakeSite, seedEco, approverConfig, signAll } from './helpers/fakeForge.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runAnalysis } from '../src/services/analysis.js';
import { createApprovals, evaluateGate } from '../src/services/approvalsService.js';
import { postRedlines } from '../src/services/redlineService.js';
import { publishReport } from '../src/services/reportService.js';
import { saveConfig, getAnalysis, updateEcoIndex, getEcoIndex, listHolds } from '../src/services/storage.js';
import { uiResolver } from '../src/handlers/resolvers.js';
import { importBom } from '../src/services/bomService.js';
import { redactAnalysisForViewer } from '../src/services/visibility.js';
import { checkChangeImpact } from '../src/handlers/actions.js';
import { bomEdgesFromPage, whereUsed, parseBomCsv, extractParts } from '../src/domain/index.js';
import { saveProfile } from '../src/services/ecoProfile.js';
import { productionGate } from '../src/handlers/validator.js';
import { pipelineConsumer } from '../src/handlers/autopilot.js';

async function setup({ config = {} } = {}) {
  const site = installFakeSite();
  await saveConfig(approverConfig(config));
  seedEco(site);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  return site;
}
const taskFor = (site, dept) => site.approvalsOf('ENG-1').find((t) => t.fields.labels.includes(`rg-dept-${dept}`) && !t.fields.labels.includes('rg-superseded'));
const release = () => productionGate({ issue: { id: '10100', key: 'ENG-1' }, transition: { to: { id: '10001' } }, user: { accountId: 'u-eng' } });
const changePart = async (proposedPart) => saveProfile('user', 'ENG-1', { ...(await getAnalysis('ENG-1')).profile, proposedPart });

async function reportBody(site) {
  const res = await publishReport({ issueKey: 'ENG-1', accountId: 'u-eng', spaceId: '9' });
  return site.pages.get(res.pageId).body.storage.value;
}
const approvalsSection = (html) => html.split('Approvals and sign-offs')[1].split('<h2>')[0];

test('audit report never shows a refused approval as Approved', async () => {
  const site = await setup();
  signAll(site, 'ENG-1', { only: (t) => !t.fields.labels.includes('rg-dept-quality') });
  site.transition(taskFor(site, 'quality').key, 'Rejected', 'u-qa');
  const html = await reportBody(site);
  const row = approvalsSection(html).split('<tr>').find((r) => r.includes('>Quality'));
  assert.match(row, /REJECTED/);
  assert.doesNotMatch(row, /APPROVED/);
  assert.doesNotMatch(html, /APPROVALS COMPLETE/);
});

test('audit report does not carry sign-offs of an earlier revision forward', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  assert.equal((await release()).result, true);
  await changePart('ZZ-999');
  const html = await reportBody(site);
  assert.doesNotMatch(approvalsSection(html), /APPROVED/);
  assert.doesNotMatch(html, /APPROVALS COMPLETE/);
  assert.doesNotMatch(html, /All required department approvals complete/);
  assert.match(html, /changed after it was analysed/);
});

test('the approval label cannot exempt a never-analysed ECO from the gate', async () => {
  const site = installFakeSite();
  await saveConfig(approverConfig());
  seedEco(site);
  site.issue('ENG-1').fields.labels = ['eco', 'rippleguard-approval'];
  assert.equal((await release()).result, false);
});

test('a copied rg-superseded label cannot discard a rejection', async () => {
  const site = await setup();
  signAll(site, 'ENG-1', { only: (t) => !t.fields.labels.includes('rg-dept-quality') });
  const task = taskFor(site, 'quality');
  site.transition(task.key, 'Rejected', 'u-qa');
  task.fields.labels.push('rg-superseded');
  const again = await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  assert.equal(again.created.length, 0);
  assert.match((await evaluateGate('ENG-1', { as: 'user' })).reasons.join(' '), /refused/);
});

test('the newest approvals are still loaded after many revisions', async () => {
  const site = await setup();
  const old = Array.from({ length: 70 }, (_, i) => String(1000 + i));
  await updateEcoIndex('ENG-1', (prev) => ({ approvalIds: [...old, ...prev.approvalIds] }));
  assert.ok((await getEcoIndex('ENG-1')).approvalIds.length > 60);
  site.fail(/POST \/rest\/api\/3\/search\/jql/, 500);
  signAll(site, 'ENG-1');
  assert.equal((await evaluateGate('ENG-1', { as: 'user' })).state, 'ready');
});

test('redlines are posted again when the proposed part changes', async () => {
  await setup();
  assert.ok((await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng' })).posted.length);
  assert.equal((await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng' })).posted.length, 0);
  await changePart('ZZ-999');
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng' });
  assert.ok((await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng' })).posted.length);
});

test('when the first-choice approver wrote the ECO, the next configured approver is routed', async () => {
  const config = approverConfig();
  config.departments.quality.approvers = [{ accountId: 'u-eng' }, { accountId: 'u-qa' }];
  const site = installFakeSite();
  await saveConfig(config);
  seedEco(site);
  const analysis = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng' });
  assert.equal(analysis.departments.find((d) => d.id === 'quality').approver.accountId, 'u-qa');
});

test('the autopilot consumer is wired the way @forge/events v2 delivers events', async () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const block = manifest.split(/\n {2}consumer:\n/)[1].split(/\n {2}# /)[0];
  assert.match(block, /function: pipeline-consumer/);
  assert.doesNotMatch(block, /resolver:/);
  const site = installFakeSite();
  await saveConfig(approverConfig());
  seedEco(site);
  await pipelineConsumer({ body: { issueKey: 'ENG-1', accountId: 'u-eng' }, queueName: 'rippleguard-pipeline' }, {});
  assert.ok(site.comments.some((c) => c.key === 'ENG-1'));
});

test('a re-run by someone who sees fewer documents cannot drop a required approval', async () => {
  const site = await setup();
  const required = async () => (await getAnalysis('ENG-1')).departments.filter((d) => d.required).map((d) => d.id);
  assert.ok((await required()).includes('manufacturing'));
  site.currentUser = 'u-other';
  site.hiddenPages.add('101');
  site.hiddenPages.add('102');
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-other' });
  assert.ok((await required()).includes('manufacturing'));
  assert.ok((await required()).includes('documentControl'));
});

test('departments set as always required for a change type are required', async () => {
  const site = installFakeSite();
  await saveConfig(approverConfig({ requiredByChangeType: { design: ['regulatory'] } }));
  seedEco(site);
  const analysis = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng' });
  assert.equal(analysis.profile.changeType, 'design');
  assert.ok(analysis.departments.find((d) => d.id === 'regulatory').required);
});

test('an administrator can lift the hold of a deleted ECO, and nobody can lift one for an existing ECO', async () => {
  const site = await setup();
  const call = (name, payload = {}) => uiResolver({ call: { functionKey: name, payload }, context: {} }, { principal: { accountId: site.currentUser } });
  site.currentUser = 'u-lead';
  assert.equal((await call('page.releaseOrphanHold', { ecoKey: 'ENG-1' })).ok, false);
  site.issues.delete('ENG-1');
  assert.deepEqual((await call('page.getDashboard')).data.orphanHolds, [{ ecoKey: 'ENG-1', parts: ['BC-X200'] }]);
  site.currentUser = 'u-other';
  assert.equal((await call('page.releaseOrphanHold', { ecoKey: 'ENG-1' })).error.code, 'FORBIDDEN');
  site.currentUser = 'u-lead';
  assert.equal((await call('page.releaseOrphanHold', { ecoKey: 'ENG-1' })).data.released, true);
  assert.ok((await listHolds()).every((h) => !h.active));
});

const table = (...rows) => `<table><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td><p>${c}</p></td>`).join('')}</tr>`).join('')}</tbody></table>`;

test('where-used traces a part up through Confluence BOMs and the imported CSV', async () => {
  const site = installFakeSite();
  await saveConfig(approverConfig());
  seedEco(site);
  site.addPage({ id: '102', title: 'BOM PCA-100 Connector Board', storage: table(['Part number', 'Qty'], ['BC-X200', '2']) });
  await importBom('parent,child\nES-300,PCA-100\nES-300,ES-300\nFLEET-9,ES-300');
  const analysis = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng' });
  assert.deepEqual(analysis.impacts.assemblies.map((a) => [a.part, a.level]), [['PCA-100', 1], ['ES-300', 2], ['FLEET-9', 3]]);
  assert.ok(analysis.risk.factors.some((f) => f.id === 'where-used'));
  const check = await checkChangeImpact({ partNumber: 'ES-300' }, { accountId: 'u-eng' });
  assert.equal(check.onHold, false);
  assert.deepEqual(check.containsHeld, [{ component: 'BC-X200', ecoKey: 'ENG-1' }]);

  // hiding the only BOM page hides everything found through it
  site.currentUser = 'u-other';
  site.hiddenPages.add('102');
  const { analysis: seen } = await redactAnalysisForViewer(analysis, { as: 'user' });
  assert.deepEqual(seen.impacts.assemblies, []);
  assert.doesNotMatch(JSON.stringify(seen.risk), /PCA-100|FLEET-9/);
});

test('BOM parsing handles indented levels, parent columns, cycles and standard fasteners', () => {
  const indented = table(['Level', 'Part number'], ['1', 'SUB-10'], ['2', 'BC-X200']);
  assert.deepEqual(bomEdgesFromPage('BOM TOP-100', indented), [{ child: 'SUB-10', parent: 'TOP-100' }, { child: 'BC-X200', parent: 'SUB-10' }]);
  const cyclic = [{ child: 'A-1', parent: 'B-2' }, { child: 'B-2', parent: 'A-1' }];
  assert.deepEqual(whereUsed(['A-1'], cyclic).map((a) => a.part), ['B-2']);
  assert.deepEqual(parseBomCsv('Assembly;Part number\nPCA-100;BC-X200\nbad;;').edges, [['PCA-100', 'BC-X200']]);
  assert.deepEqual(extractParts('Replace DIN933-M8x20 with ISO4017-M8x20'), ['DIN933-M8X20', 'ISO4017-M8X20']);
  assert.deepEqual(extractParts('Tighten the M8x20 screws per ISO 9001'), []);
});
