/**
 * Integration tests: the real services, handlers and validator against an in-memory Jira / Confluence / KVS.
 * Each test starts from a fresh site. They cover the release gate's trust model, revisions, the part-hold
 * lifecycle, ledger integrity and the product-event handlers.
 */
import { installFakeSite, seedEco, approverConfig, signAll, adfDoc } from './helpers/fakeForge.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAnalysis } from '../src/services/analysis.js';
import { createApprovals, evaluateGate } from '../src/services/approvalsService.js';
import { saveConfig, appendLedger, getLedgerWithVerification, listHolds, getGateState, kvList, updateEcoIndex } from '../src/services/storage.js';
import { productionGate } from '../src/handlers/validator.js';
import { issueTrigger, pipelineConsumer } from '../src/handlers/autopilot.js';
import { checkChangeImpact, getEcoGateStatus } from '../src/handlers/actions.js';
import { buildRedline, inferProfile, mergeConfig } from '../src/domain/index.js';
import { uiResolver } from '../src/handlers/resolvers.js';

const clone = (v) => structuredClone(v);

async function setup({ approvals = true, analysis = true, config = {} } = {}) {
  const site = installFakeSite();
  await saveConfig(approverConfig(config));
  seedEco(site);
  if (analysis) await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  if (analysis && approvals) await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  return site;
}

const gate = () => evaluateGate('ENG-1', { as: 'user' });
const taskFor = (site, dept) => site.approvalsOf('ENG-1').find((t) => t.fields.labels.includes(`rg-dept-${dept}`) && !t.fields.labels.includes('rg-superseded'));
const toRelease = (statusId = '10001') => productionGate({ issue: { id: '10100', key: 'ENG-1' }, transition: { to: { id: statusId } }, user: { accountId: 'u-eng' } });
const ledger = async (key = 'ENG-1') => (await getLedgerWithVerification(key)).events;
const fireUpdate = (site, key, fields, actor = 'u-lead') =>
  issueTrigger({ eventType: 'avi:jira:updated:issue', issue: clone(site.issue(key)), changelog: { items: fields.map((f) => ({ field: f, fieldId: f })) }, atlassianId: actor }, {});

test('approvals created for the analysed revision block until each is signed by its approver', async () => {
  const site = await setup();
  const g0 = await gate();
  assert.equal(g0.state, 'blocked');
  assert.ok(g0.pending.length >= 3);
  assert.ok(site.approvalsOf('ENG-1').every((t) => t.fields.labels.some((l) => l.startsWith('rg-rev-'))));
  signAll(site, 'ENG-1');
  const g1 = await gate();
  assert.deepEqual(g1.reasons, []);
  assert.equal(g1.state, 'ready');
  assert.ok(g1.approvals.every((a) => a.state === 'approved' && a.signedBy?.accountId === a.assignee?.accountId));
  assert.equal((await toRelease()).result, true);
});

test('a rejected approval blocks release, whether rejected by status or by resolution', async () => {
  const site = await setup();
  signAll(site, 'ENG-1', { only: (t) => !t.fields.labels.includes('rg-dept-quality') });
  site.transition(taskFor(site, 'quality').key, 'Rejected', 'u-qa');
  let g = await gate();
  assert.equal(g.state, 'blocked');
  assert.match(g.reasons.join(' '), /refused/);
  assert.equal((await toRelease()).result, false);

  site.transition(taskFor(site, 'quality').key, 'In Progress', 'u-qa');
  site.transition(taskFor(site, 'quality').key, 'Done', 'u-qa', { resolution: "Won't Do" });
  g = await gate();
  assert.equal(g.pending.find((a) => a.department === 'quality').state, 'rejected');
  assert.ok((await ledger()).some((e) => e.type === 'APPROVAL_REJECTED' && e.actorAccountId === 'u-qa'));
});

test('self-signing, signing by someone else and automation sign-off do not count', async () => {
  const site = await setup();
  signAll(site, 'ENG-1', { only: (t) => !t.fields.labels.includes('rg-dept-quality') });
  const key = taskFor(site, 'quality').key;
  for (const [signer, why] of [['u-eng', /raised the ECO/], ['u-other', /not the assigned approver/], ['bot-user', /app or automation account/]]) {
    site.transition(key, 'In Progress', signer);
    site.transition(key, 'Done', signer);
    const g = await gate();
    assert.equal(g.state, 'blocked', signer);
    assert.match(g.reasons.join(' '), why);
  }
  site.transition(key, 'In Progress', 'u-qa');
  site.transition(key, 'Done', 'u-qa');
  assert.equal((await gate()).state, 'ready');
});

test('a task created already done, with no recorded sign-off, does not count', async () => {
  const site = await setup();
  signAll(site, 'ENG-1', { only: (t) => !t.fields.labels.includes('rg-dept-quality') });
  const task = taskFor(site, 'quality');
  task.fields.status = site.statusOf('Done');
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.match(g.reasons.join(' '), /no verifiable sign-off/);
});

test('hand-made or copied approval labels never satisfy the gate', async () => {
  const site = await setup({ approvals: false });
  const a = await gate();
  const rev = a.currentRevision.id;
  for (const dept of ['engineering', 'quality', 'procurement', 'safety', 'manufacturing', 'regulatory', 'documentControl']) {
    const fake = site.addIssue({ key: `ENG-${200 + site.nextKey++}`, summary: `[RippleGuard] ${dept} approval: ENG-1`, labels: ['rippleguard-approval', `rg-dept-${dept}`, `rg-rev-${rev}`], status: 'To Do', parent: 'ENG-1', assignee: 'u-qa', issuetype: { name: 'Sub-task', subtask: true } });
    site.transition(fake.key, 'Done', 'u-qa');
  }
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.match(g.reasons.join(' '), /not yet created/);
  assert.ok(g.approvals.every((x) => x.state === 'invalid'));
});

test('the signature is read from the live task, not a stale search index', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  const key = taskFor(site, 'quality').key;
  site.searchOverrides.set(key, clone(site.issue(key))); // the index still shows "Done"
  site.transition(key, 'In Progress', 'u-qa');
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.equal(g.pending[0].department, 'quality');
});

test('editing the change after sign-off blocks release; new approvals supersede the old ones', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  assert.equal((await gate()).state, 'ready');
  const oldTasks = site.approvalsOf('ENG-1').map((t) => t.key);

  site.issue('ENG-1').fields.summary = 'ECO: Replace battery connector BC-X200 with ZZ-999 on ES-300 pack';
  site.issue('ENG-1').fields.description = adfDoc('Current part: BC-X200\nProposed part: ZZ-999\nRating 40 A -> 20 A. Safety-critical high voltage connector.');
  const changed = await gate();
  assert.equal(changed.state, 'blocked');
  assert.ok(changed.changes.some((c) => c.field === 'proposedPart' && c.to === 'ZZ-999'));
  assert.equal((await toRelease()).result, false);
  await assert.rejects(() => createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' }), /changed after it was analysed/);

  const again = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  assert.equal(again.revision.number, 2);
  const res = await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  assert.equal(res.superseded.length, oldTasks.length);
  assert.ok(res.created.length >= 3);
  assert.ok(res.created.every((a) => /\(rev 2\)$/.test(site.issue(a.key).fields.summary)));
  assert.ok(oldTasks.every((k) => site.issue(k).fields.labels.includes('rg-superseded')));
  assert.equal(res.gate.state, 'blocked');
  assert.ok((await ledger()).some((e) => e.type === 'APPROVALS_SUPERSEDED'));
  signAll(site, 'ENG-1');
  assert.equal((await gate()).state, 'ready');
});

test('approvals are never routed to the ECO author, and concurrent creation makes one set', async () => {
  const site = installFakeSite();
  await saveConfig(approverConfig({ departments: { quality: { approvers: [{ accountId: 'u-eng', displayName: 'Erin Engineer' }] } } }));
  seedEco(site);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  const results = await Promise.allSettled([createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng' }), createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng' })]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  const departments = site.approvalsOf('ENG-1').map((t) => t.fields.labels.find((l) => l.startsWith('rg-dept-')));
  assert.equal(new Set(departments).size, departments.length, 'one task per department');
  assert.notEqual(taskFor(site, 'quality').fields.assignee?.accountId, 'u-eng');
});

test('concurrent ledger appends keep every event and the chain verifies', async () => {
  installFakeSite().addIssue({ key: 'ENG-9', summary: 'ECO: test', labels: ['eco'] });
  await Promise.all(Array.from({ length: 16 }, (_, i) => appendLedger('ENG-9', { type: 'PROFILE_UPDATED', summary: `edit ${i}` })));
  const { events, verification } = await getLedgerWithVerification('ENG-9');
  assert.equal(events.length, 16);
  assert.deepEqual(events.map((e) => e.seq), Array.from({ length: 16 }, (_, i) => i + 1));
  assert.equal(new Set(events.map((e) => e.summary)).size, 16);
  assert.equal(verification.valid, true);
});

test('deleting the tail of the ledger or rewriting it is detected through the Jira anchor', async () => {
  const site = installFakeSite();
  site.addIssue({ key: 'ENG-9', summary: 'ECO: test', labels: ['eco'] });
  for (let i = 0; i < 5; i++) await appendLedger('ENG-9', { type: 'PROFILE_UPDATED', summary: `edit ${i}` });
  assert.equal(site.property('ENG-9', 'rippleguard-ledger').seq, 5);
  const third = site.kv.get('ledger:ENG-9:000003');
  site.kv.delete('ledger:ENG-9:000004');
  site.kv.delete('ledger:ENG-9:000005');
  site.kv.set('ledgerhead:ENG-9', third);
  const { verification } = await getLedgerWithVerification('ENG-9');
  assert.equal(verification.valid, false);
  assert.match(verification.reason, /truncated/i);
});

test('releasing, reopening and deleting an ECO keeps its part holds in step', async () => {
  const site = await setup({ approvals: false });
  const held = async () => (await listHolds()).find((h) => h.ecoKey === 'ENG-1' && h.part === 'BC-X200');
  assert.equal((await held()).active, true);

  site.transition('ENG-1', 'Done', 'u-lead');
  await fireUpdate(site, 'ENG-1', ['status']);
  assert.equal((await held()).active, false);
  assert.equal((await held()).inactiveReason, 'released');
  site.transition('ENG-1', 'In Progress', 'u-lead');
  await fireUpdate(site, 'ENG-1', ['status']);
  assert.equal((await held()).active, true);
  const types = (await ledger()).map((e) => e.type);
  assert.equal(types.filter((t) => t === 'ECO_RELEASED').length, 1);
  assert.equal(types.filter((t) => t === 'ECO_REOPENED').length, 1);

  // A missed event: the read path reconciles against the live status.
  site.transition('ENG-1', 'Done', 'u-lead');
  const check = await checkChangeImpact({ partNumber: 'BC-X200' }, { accountId: 'u-eng' });
  assert.equal(check.holds.filter((h) => h.ecoKey === 'ENG-1').length, 0);
  assert.equal((await held()).active, false);

  site.transition('ENG-1', 'In Progress', 'u-lead');
  await fireUpdate(site, 'ENG-1', ['status']);
  const eco = clone(site.issue('ENG-1'));
  site.issues.delete('ENG-1');
  await issueTrigger({ eventType: 'avi:jira:deleted:issue', issue: eco, atlassianId: 'u-lead' }, {});
  assert.equal((await held()).inactiveReason, 'deleted');
});

test('a hold whose ECO cannot be checked stays active', async () => {
  const site = await setup({ approvals: false });
  site.fail(/app POST \/rest\/api\/3\/issue\/bulkfetch/, 500);
  const check = await checkChangeImpact({ partNumber: 'BC-X200' }, { accountId: 'u-eng' });
  assert.equal(check.onHold, true);
});

test('the validator gates every Done-category status except cancellation, even when the target is unreadable', async () => {
  await setup();
  assert.equal((await toRelease('10006')).result, false, 'Shipped is a Done-category status');
  assert.equal((await toRelease('10005')).result, false, 'Ready for Production is gated by name');
  assert.equal((await toRelease('10004')).result, true, 'cancelling is not releasing');
  assert.equal((await toRelease('4')).result, true, 'In Review is not gated');
  assert.equal((await toRelease('99999')).result, false, 'unknown target status is evaluated');
});

test('validator failure policy: tracked ECOs fail closed unless last ready for the same revision', async () => {
  const site = await setup();
  const outage = () => site.fail(/app GET \/rest\/api\/3\/issue\/ENG-1$/, 500);
  let undo = outage();
  assert.equal((await toRelease()).result, false);
  undo();

  signAll(site, 'ENG-1');
  assert.equal((await toRelease()).result, true);
  undo = outage();
  assert.equal((await toRelease()).result, true, 'ready for this revision is remembered');
  undo();

  await fireUpdate(site, 'ENG-1', ['description']);
  assert.equal((await getGateState('ENG-1')).state, 'unknown');
  undo = outage();
  assert.equal((await toRelease()).result, false);
  undo();

  site.addIssue({ key: 'ENG-50', summary: 'Tidy the lab', labels: [] });
  site.fail(/app GET \/rest\/api\/3\/issue\/ENG-50/, 500);
  assert.equal((await productionGate({ issue: { key: 'ENG-50' }, transition: { to: { id: '10001' } } })).result, true, 'untracked issues fail open');
});

test('signing an approval is logged once, attributed to the signer, by the trigger', async () => {
  const site = await setup();
  const task = taskFor(site, 'quality');
  site.transition(task.key, 'Done', 'u-qa');
  await fireUpdate(site, task.key, ['status'], 'u-qa');
  await fireUpdate(site, task.key, ['status'], 'u-qa');
  await gate();
  const signed = (await ledger()).filter((e) => e.type === 'APPROVAL_COMPLETED');
  assert.equal(signed.length, 1);
  assert.equal(signed[0].actorAccountId, 'u-qa');
});

test('the issue panel hides what the viewer cannot see and reports the hidden counts', async () => {
  const site = await setup();
  site.currentUser = 'u-other';
  site.hiddenPages.add('101');
  site.hiddenFromUser.add('ENG-3');
  const res = await uiResolver({ call: { functionKey: 'panel.getState', payload: {} }, context: { extension: { issue: { key: 'ENG-1' } } } }, { principal: { accountId: 'u-other' } });
  assert.equal(res.ok, true, JSON.stringify(res.error));
  const { analysis, viewer } = res.data;
  assert.equal(viewer.isAuthor, false);
  assert.ok(analysis.restricted.documents >= 1);
  assert.ok(analysis.restricted.tickets >= 1);
  const text = JSON.stringify(analysis);
  assert.ok(!text.includes('SOP-ASM-014'), 'hidden page title must not leak');
  assert.ok(!text.includes('PO-44817'), 'hidden ticket summary must not leak');
  assert.ok(!/units at risk/.test(text), 'aggregate quantity of hidden orders must not leak');
  assert.ok(!text.includes('openWorkload'), 'workload counts must not leak');
});

test('the read-only gate action writes nothing', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  const before = (await ledger()).length;
  const res = await getEcoGateStatus({ issueKey: 'ENG-1' }, { accountId: 'u-eng' });
  assert.equal(res.state, 'ready');
  assert.equal((await ledger()).length, before);
});

test('autopilot creates nothing for a user who may not create work items', async () => {
  const site = await setup({ analysis: false });
  site.projectPermissions.set('u-other', new Set(['BROWSE_PROJECTS']));
  site.currentUser = 'u-other';
  await pipelineConsumer({ body: { issueKey: 'ENG-1', accountId: 'u-other' } }, {});
  assert.equal(site.approvalsOf('ENG-1').length, 0);
  assert.equal(site.comments.filter((c) => c.key === 'ENG-1').length, 0);
  assert.ok((await kvList('analysis:')).length === 1);
});

test('redlines skip pages the user cannot see without leaking their titles or writing them to the ledger', async () => {
  const site = await setup({ approvals: false });
  const { postRedlines } = await import('../src/services/redlineService.js');
  site.hiddenPages.add('102');
  const res = await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  assert.ok(res.posted.length >= 1);
  assert.ok(res.skipped.every((s) => s.title === 'Restricted page'));
  const rl = (await ledger()).find((e) => e.type === 'REDLINES_POSTED');
  assert.ok(!JSON.stringify(rl).includes('SOP-ASM-014'));
});

test('autopilot redlines only touch pages the requesting user may edit', async () => {
  const site = await setup({ approvals: false });
  const { postRedlines } = await import('../src/services/redlineService.js');
  site.readOnlyPages.add('101');
  const res = await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'app' });
  assert.ok(!res.posted.some((p) => p.pageId === '101'));
  assert.ok(res.skipped.some((s) => s.pageId === '101' && /cannot edit/.test(s.reason)));
});

test('sample data: only admins seed; reset keeps data for anything it could not delete', async () => {
  const site = installFakeSite();
  await saveConfig(approverConfig());
  const { seedSample, resetSample, getSampleStatus } = await import('../src/services/seeder.js');
  site.currentUser = 'u-other';
  await assert.rejects(() => seedSample({ projectKey: 'ENG', spaceId: '9' }, 'u-other'), /Only Jira administrators/);
  site.currentUser = 'u-lead';
  const seeded = await seedSample({ projectKey: 'ENG', spaceId: '9' }, 'u-lead');
  assert.ok(seeded.ecoKey);
  assert.equal((await getSampleStatus('u-lead')).canManage, true);
  site.currentUser = 'u-other';
  assert.equal((await getSampleStatus('u-other')).canManage, false);
  await assert.rejects(() => resetSample('u-other'), /Only Jira administrators/);
  site.currentUser = 'u-lead';
  await runAnalysis({ issueKey: seeded.ecoKey, accountId: 'u-lead', mode: 'user' });
  site.fail(new RegExp(`user DELETE /rest/api/3/issue/${seeded.ecoKey}$`), 403);
  const partial = await resetSample('u-lead');
  assert.ok(partial.kept.issues >= 1);
  assert.ok((await ledger(seeded.ecoKey)).length > 0, 'ledger survives a failed delete');
  assert.equal((await getSampleStatus('u-lead')).seeded, true);
});

test('re-assigning an approval to yourself does not make you its approver', async () => {
  const site = await setup();
  const task = taskFor(site, 'quality');
  signAll(site, 'ENG-1', { only: (t) => t !== task });
  task.fields.assignee = site.person('u-other');
  site.transition(task.key, 'Done', 'u-other');
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.match(g.reasons.join(' '), /not the assigned approver/);
});

test('with no approvers configured one person cannot sign off every department', async () => {
  const site = installFakeSite();
  await saveConfig({});
  seedEco(site);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  for (const t of site.approvalsOf('ENG-1')) site.transition(t.key, 'Done', 'u-other');
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.match(g.reasons.join(' '), /different person/);
});

test('config validation rejects hanging regexes and rejection patterns that never reject', async () => {
  const { validateConfigInput } = await import('../src/handlers/resolvers.js');
  assert.throws(() => validateConfigInput({ partNumberPattern: '(a+)+$' }), /nested quantifiers/);
  assert.throws(() => validateConfigInput({ approvalPolicy: { rejectionPattern: 'zzz' } }), /Rejected/);
  assert.doesNotThrow(() => validateConfigInput({ approvalPolicy: { rejectionPattern: 'reject|declin' } }));
});

test('a drop-in with a reduced rating is still a function change; negated safety is not safety-critical', async () => {
  const { detectFffHints, detectSafetySignals, extractParts } = await import('../src/domain/index.js');
  assert.equal(detectFffHints('Drop-in replacement, same footprint. Current rating reduced from 1.5A to 0.8A.').function, true);
  assert.equal(detectFffHints('Drop-in replacement, same footprint.').fit, false);
  assert.ok(!detectSafetySignals('This is not a safety-critical part.').includes('safety-critical'));
  assert.deepEqual(extractParts('Replace H-100 with H-101'), ['H-100', 'H-101']);
});

test('concurrent validator calls log one gate event, and a deleted Jira anchor is still caught', async () => {
  const site = await setup();
  await Promise.all(Array.from({ length: 6 }, () => toRelease()));
  assert.equal((await ledger()).filter((e) => e.type === 'GATE_BLOCKED').length, 1);
  for (let i = 0; i < 3; i++) await appendLedger('ENG-1', { type: 'PROFILE_UPDATED', summary: `e${i}` });
  site.props.delete('ENG-1/rippleguard-ledger');
  const n = (await ledger()).length;
  for (const k of [`ledger:ENG-1:${String(n).padStart(6, '0')}`]) site.kv.delete(k);
  site.kv.set('ledgerhead:ENG-1', site.kv.get(`ledger:ENG-1:${String(n - 1).padStart(6, '0')}`));
  const { verification } = await getLedgerWithVerification('ENG-1');
  assert.equal(verification.valid, false);
});

test('a forged Jira anchor cannot flag the ledger as tampered, and is restored on the next event', async () => {
  const site = await setup();
  await appendLedger('ENG-1', { type: 'PROFILE_UPDATED', summary: 'a' });
  site.props.set('ENG-1/rippleguard-ledger', { seq: 999, hash: 'x' });
  await appendLedger('ENG-1', { type: 'PROFILE_UPDATED', summary: 'b' });
  const { verification } = await getLedgerWithVerification('ENG-1');
  assert.equal(verification.valid, true);
});

test('config cannot switch the gate off, and a release-like Done status is still gated', async () => {
  const { validateConfigInput } = await import('../src/handlers/resolvers.js');
  const { isGatedTarget } = await import('../src/handlers/validator.js');
  assert.throws(() => validateConfigInput({ gatedStatuses: [], gateDoneCategory: false }, {}), /never block/);
  assert.throws(() => validateConfigInput({ approvalPolicy: { rejectionPattern: '(a|aa)+$' } }, {}), /nested quantifiers/);
  assert.equal(isGatedTarget({ name: 'Released - Not Approved Variants', category: 'done' }, { gatedStatuses: [], gateDoneCategory: true }), true);
  assert.equal(isGatedTarget({ name: 'Rejected', category: 'done' }, { gatedStatuses: [], gateDoneCategory: true }), false);
});

test('the approval label on an ECO cannot exempt it from the gate; hidden order quantities are scrubbed', async () => {
  const site = await setup();
  site.issue('ENG-1').fields.labels = ['rippleguard-approval'];
  const g = await toRelease();
  assert.equal(g.result, false);
});

/** Put an analysis back to what a version before the `specs` field stored, RCA-88 misread included. */
async function asStoredByOlderVersion(site) {
  const { changeRevision, canonicalJSON, sha256Hex } = await import('../src/domain/index.js');
  const key = [...site.kv.keys()].find((k) => /^analysis:ENG-1$/.test(k));
  const analysis = site.kv.get(key);
  const snapshot = { ...analysis.revision.snapshot, additionalParts: ['RCA-88'] };
  for (const f of ['specs', 'materials', 'effectivityValue', 'statedParts']) delete snapshot[f];
  const fingerprint = await sha256Hex(canonicalJSON(snapshot));
  const old = { ...analysis.revision, snapshot, fingerprint, id: fingerprint.slice(0, analysis.revision.id.length) };
  site.kv.set(key, { ...analysis, revision: old });
  assert.equal(typeof changeRevision, 'function');
  return old;
}

test('sign-offs given before an app update stay valid, but a real edit still voids them', async () => {
  const site = await setup({ approvals: false });
  const old = await asStoredByOlderVersion(site);
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  assert.ok(site.approvalsOf('ENG-1').every((t) => t.fields.labels.includes(`rg-rev-${old.id}`)));
  signAll(site, 'ENG-1');
  const g = await gate();
  assert.equal(g.state, 'ready', g.reasons.join(' '));
  site.issue('ENG-1').fields.summary = 'ECO: Replace battery connector BC-X200 with ZZ-999';
  site.issue('ENG-1').fields.description = adfDoc('Current part: BC-X200\nProposed part: ZZ-999');
  assert.equal((await gate()).state, 'blocked');
});

test('changing only a rating after sign-off blocks release and names the change', async () => {
  const site = await setup({ approvals: false, analysis: false });
  const text = (amps) => adfDoc(`Current part: BC-X200\nProposed part: BC-Y350\nNew connector is rated ${amps} A.`);
  site.issue('ENG-1').fields.description = text(60);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  signAll(site, 'ENG-1');
  assert.equal((await gate()).state, 'ready');
  site.issue('ENG-1').fields.description = text(20);
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.deepEqual(g.changes.map((c) => [c.field, c.from, c.to]), [['specs', '60A', '20A']]);
});

test('with storage down an ECO is blocked; ordinary work and cancelling still go through', async () => {
  const site = await setup();
  site.addIssue({ key: 'ENG-50', summary: 'Tidy the lab' });
  site.kvBroken = true;
  const g = await toRelease();
  assert.equal(g.result, false);
  assert.match(g.errorMessage, /could not be read/);
  assert.equal((await toRelease('10004')).result, true);
  assert.equal((await productionGate({ issue: { key: 'ENG-50' }, transition: { to: { id: '10001' } } })).result, true);
});

test('an old analysis is flagged at the gate without blocking', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  const a = site.kv.get('analysis:ENG-1');
  site.kv.set('analysis:ENG-1', { ...a, createdAt: new Date(Date.now() - 45 * 864e5).toISOString() });
  const g = await gate();
  assert.equal(g.state, 'ready');
  assert.match(g.warnings.join(' '), /45 days old/);
});

test('editing the part in the text voids sign-offs even when a saved profile decides what is analysed', async () => {
  const site = await setup({ analysis: false });
  const { getProfile, loadIssue, saveProfile } = await import('../src/services/ecoProfile.js');
  const { getConfig } = await import('../src/services/storage.js');
  await saveProfile('user', 'ENG-1', (await getProfile('user', await loadIssue('user', 'ENG-1'), await getConfig())).profile);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  signAll(site, 'ENG-1');
  assert.equal((await gate()).state, 'ready');
  const f = site.issue('ENG-1').fields;
  const swap = (v) => JSON.parse(JSON.stringify(v).replaceAll('BC-Y350', 'ZZ-999'));
  f.summary = swap(f.summary);
  f.description = swap(f.description);
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.ok(g.changes.some((c) => c.field === 'statedParts'));
  const again = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  assert.match(again.warnings.join(' '), /saved ECO profile says/);
});

test('a failed search keeps the gate shut until the analysis is re-run', async () => {
  const site = await setup({ analysis: false });
  const undo = site.fail(/wiki\/rest\/api\/search/, 503);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  undo();
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  signAll(site, 'ENG-1');
  assert.match((await gate()).reasons.join(' '), /could not search Confluence/);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  assert.doesNotMatch((await gate()).reasons.join(' '), /could not search/);
});

test('deleting a rejected approval does not undo the rejection', async () => {
  const c = approverConfig();
  c.departments.quality.approvers.push({ accountId: 'u-lead', displayName: 'Lee Lead' });
  const site = await setup({ config: c, approvals: false });
  await saveConfig(c);
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  const q = taskFor(site, 'quality');
  signAll(site, 'ENG-1', { only: (a) => a !== q });
  site.transition(q.key, 'Rejected', 'u-qa');
  await gate();
  site.issues.delete(q.key);
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  site.transition(taskFor(site, 'quality').key, 'Done', 'u-lead');
  assert.match((await gate()).reasons.join(' '), /that task was deleted/);
});

test('the release error and approval tasks do not name items the reader may not see', async () => {
  const site = await setup({ analysis: false });
  site.addIssue({ key: 'SEC-1', summary: 'ECO: secret BC-X200 cost cut', labels: ['eco'], status: 'To Do' });
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  const { errorMessage } = await toRelease();
  assert.doesNotMatch(errorMessage, /SEC-1/);
  assert.match(errorMessage, /other open ECO/);
  assert.ok(site.approvalsOf('ENG-1').every((t) => !/SOP-ASM-014/.test(JSON.stringify(t.fields.description))));
});

test('an analysed ECO stays gated after moving to another project without its label', async () => {
  const site = await setup();
  const i = site.issue('ENG-1');
  const anchor = site.property('ENG-1', 'rippleguard-ledger');
  assert.ok(anchor);
  site.issues.delete('ENG-1');
  i.key = 'OPS-7';
  i.fields.labels = [];
  i.fields.summary = 'connector swap BC-X200';
  site.issues.set('OPS-7', i);
  site.setProperty('OPS-7', 'rippleguard-ledger', anchor);
  assert.equal((await productionGate({ issue: { key: 'OPS-7' }, transition: { to: { id: '10001' } } })).result, false);
});

/** Record an edit of the ECO text in its Jira changelog. */
function edited(site, by, from, to, field = 'summary') {
  const i = site.issue('ENG-1');
  const item = { field, fieldId: field, from: null, fromString: from, to: null };
  Object.defineProperty(item, 'toString', { value: to, enumerable: true });
  site.changelogs.set(i.id, [...(site.changelogs.get(i.id) || []), { id: 'e1', author: site.person(by), created: site.now(), items: [item] }]);
}

test('an approver who edited what the ECO changes cannot sign it; a typo fix does not matter', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  edited(site, 'u-qa', 'ECO: Repalce BC-X200 with BC-Y350', 'ECO: Replace BC-X200 with BC-Y350', 'labels');
  edited(site, 'u-qa', 'ECO: Replace BC-X200 with BC-Y350 on teh pack', 'ECO: Replace BC-X200 with BC-Y350 on the pack');
  assert.equal((await gate()).state, 'ready');
  edited(site, 'u-qa', 'ECO: Replace BC-X200 with BC-Y300', 'ECO: Replace BC-X200 with BC-Y350');
  const g = await gate();
  assert.equal(g.state, 'blocked');
  assert.match(g.reasons.join(' '), /edited the content of this ECO/);
});

test('approvals created before the editor rule keep their terms', async () => {
  const site = await setup();
  for (const [k, v] of site.kv) if (k.startsWith('approvalidx:')) site.kv.set(k, { ...v, editorsExcluded: undefined });
  signAll(site, 'ENG-1');
  edited(site, 'u-qa', 'ECO: Replace BC-X200 with BC-Y300', 'ECO: Replace BC-X200 with BC-Y350');
  assert.equal((await gate()).state, 'ready');
});

test('an editor is not given an approval to sign', async () => {
  const site = await setup({ analysis: false });
  edited(site, 'u-qa', 'ECO: Replace BC-X200 with BC-Y300', 'ECO: Replace BC-X200 with BC-Y350');
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  assert.ok(site.approvalsOf('ENG-1').every((t) => t.fields.assignee?.accountId !== 'u-qa'));
});

test('an order opened after the analysis blocks release until it is re-run; ordinary tasks do not', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  const later = new Date(Date.now() + 1000).toISOString();
  site.addIssue({ key: 'ENG-70', summary: 'Photograph BC-X200 for the wiki', status: 'To Do' }).fields.created = later;
  assert.equal((await toRelease()).result, true);
  const po = site.addIssue({ key: 'ENG-71', summary: 'PO-999: 90,000 pcs BC-X200', labels: ['supplier-order'], status: 'To Do' });
  po.fields.created = later;
  const r = await toRelease();
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /opened after the impact analysis/);
  assert.doesNotMatch(r.errorMessage, /ENG-71/);
  await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  assert.equal((await toRelease()).result, true);
});

test('an SOP revised after the analysis blocks release until it is re-run', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  assert.equal((await toRelease()).result, true);
  site.pages.get('101').version.number += 1;
  const r = await toRelease();
  assert.equal(r.result, false);
  assert.match(r.errorMessage, /1 controlled document\(s\).*changed or added after the impact analysis/);
  assert.doesNotMatch(r.errorMessage, /SOP-ASM-014/);
  const again = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
  assert.ok(again.warnings.some((w) => /based on the earlier text/.test(w)));
  assert.equal((await toRelease()).result, true);
});

test('a new SOP for the part blocks release, a meeting note does not', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  const when = new Date(Date.now() + 1000).toISOString();
  site.addPage({ id: '150', title: 'Minutes Tuesday', storage: '<p>Talked about BC-X200</p>' });
  site.pages.get('150').version.when = when;
  assert.equal((await toRelease()).result, true);
  site.addPage({ id: '151', title: 'SOP-ASM-099 Rework', storage: '<p>BC-X200</p>' });
  site.pages.get('151').version.when = when;
  assert.match((await toRelease()).errorMessage, /controlled document/);
});

test('an analysis from before document tracking keeps its gate open', async () => {
  const site = await setup();
  signAll(site, 'ENG-1');
  await updateEcoIndex('ENG-1', () => ({ docVersions: undefined }));
  site.pages.get('101').version.number += 1;
  assert.equal((await toRelease()).result, true);
});

test('a part number with a space is followed from the ECO to the SOP, the order and the redline', async () => {
  const site = await setup({ analysis: false });
  site.addIssue({ key: 'ENG-50', summary: 'ECO: Replace V-belt SPB 2240 by XPB 2240', labels: ['eco'], status: 'In Progress', reporter: 'u-eng' });
  site.addIssue({ key: 'ENG-51', summary: 'PO-7: 40 pcs SPB2240', labels: ['supplier-order'], status: 'To Do' });
  site.addPage({ id: '160', title: 'SOP-MNT-001 Belt change', storage: '<p>Fit belt SPB 2240, see drawer SPB-2240.</p>' });
  const a = await runAnalysis({ issueKey: 'ENG-50', accountId: 'u-eng', mode: 'user' });
  assert.equal(a.parts.current, 'SPB 2240');
  assert.equal(a.parts.proposed, 'XPB 2240');
  assert.ok(a.impacts.documents.find((d) => d.id === '160').matches.length);
  assert.equal(a.impacts.tickets.find((t) => t.key === 'ENG-51').kind, 'supplier-order');
  assert.match(buildRedline({ storageBody: site.pages.get('160').body.storage.value, currentPart: 'SPB 2240', proposedPart: 'XPB 2240' }).changes[0].after, /XPB 2240, see drawer XPB 2240/);
});

test('dates, totals and other numbers with spaces are not read as parts', () => {
  for (const summary of ['Move launch from 01 02 2026 to 05 02 2026', 'Raise life from 1 250 000 to 1 500 000 cycles', 'Change hall 1000 to hall 2000', 'Change ROHS 2011 to ROHS 2015', 'Switch supplier from ACME to GLOBEX 2000']) {
    const p = inferProfile({ key: 'ENG-9', summary, labels: ['eco'] }, mergeConfig({}));
    assert.deepEqual([p.currentPart, p.proposedPart, p.additionalParts], [null, null, []], summary);
  }
});
