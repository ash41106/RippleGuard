/**
 * End-to-end smoke flow against the in-memory fake Jira / Confluence / KVS (test/helpers/fakeForge.js):
 * analysis → approvals → redlines → report → gate → holds → sample data.   node scripts/smoke-integration.mjs
 */
import assert from 'node:assert/strict';
import { installFakeSite, seedEco, approverConfig, signAll } from '../test/helpers/fakeForge.js';
import { runAnalysis, simulate } from '../src/services/analysis.js';
import { createApprovals, evaluateGate } from '../src/services/approvalsService.js';
import { postRedlines } from '../src/services/redlineService.js';
import { publishReport } from '../src/services/reportService.js';
import { saveConfig, getLedgerWithVerification } from '../src/services/storage.js';
import { productionGate } from '../src/handlers/validator.js';
import { checkChangeImpact, listActiveEcoHolds, getEcoGateStatus } from '../src/handlers/actions.js';

const site = installFakeSite();
await saveConfig(approverConfig());
seedEco(site);

const a = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
console.log('analysis:', { risk: a.risk.score, band: a.risk.band, docs: a.impacts.documents.length, tickets: a.impacts.tickets.length, revision: a.revision.number });
assert.equal((await evaluateGate('ENG-1', { as: 'user' })).state, 'blocked');

const ap = await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
assert.ok(ap.created.length > 0);
assert.equal((await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' })).created.length, 0, 'idempotent');

const rl = await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
console.log('redlines:', rl.posted.length, 'posted,', rl.skipped.length, 'skipped');
assert.equal((await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' })).posted.length, 0, 'redlines idempotent');
console.log('report:', (await publishReport({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' })).title);

const gateReq = { issue: { key: 'ENG-1' }, transition: { to: { id: '10001' } }, user: { accountId: 'u-eng' } };
assert.equal((await productionGate(gateReq)).result, false);
signAll(site, 'ENG-1');
assert.equal((await productionGate(gateReq)).result, true);
console.log('gate:', (await getEcoGateStatus({ issueKey: 'ENG-1' }, { accountId: 'u-eng' })).summary);

assert.equal((await checkChangeImpact({ partNumber: 'bc-x200' }, {})).onHold, true);
console.log('holds:', (await listActiveEcoHolds({ limit: 5 }, {})).summary);

const { events, verification } = await getLedgerWithVerification('ENG-1');
console.log('ledger:', events.map((e) => e.type).join(' '));
assert.equal(verification.valid, true);

const sim = await simulate({ currentPart: 'BC-X200', proposedPart: 'BC-Y350', description: 'Higher current rating' }, 'u-eng', { mode: 'user' });
console.log('simulation:', sim.mode, sim.risk.score);
console.log('\nSMOKE OK');
