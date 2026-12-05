/**
 * Integration smoke test with an in-memory fake Jira / Confluence / KVS / LLM / Teamwork Graph.
 * Exercises the real services end to end without the Forge runtime:
 *   node scripts/smoke-integration.mjs
 */
import './_forge-runtime-stub.mjs';
import assert from 'node:assert/strict';
import { setTransport, setGraphTransport } from '../src/services/http.js';
import { setKvs } from '../src/services/storage.js';
import { setChat } from '../src/services/llm.js';
import { runAnalysis, simulate } from '../src/services/analysis.js';
import { createApprovals, evaluateGate } from '../src/services/approvalsService.js';
import { postRedlines } from '../src/services/redlineService.js';
import { publishReport } from '../src/services/reportService.js';
import { getLedgerWithVerification, listHolds } from '../src/services/storage.js';
import { productionGate } from '../src/handlers/validator.js';
import { checkChangeImpact, listActiveEcoHolds, getEcoGateStatus } from '../src/handlers/actions.js';
import { labelJustAdded } from '../src/handlers/autopilot.js';

/* ------------------------------------------------------------ fake KVS */
const kv = new Map();
const fakeKvs = {
  get: async (k) => (kv.has(k) ? structuredClone(kv.get(k)) : undefined),
  set: async (k, v) => void kv.set(k, structuredClone(v)),
  delete: async (k) => void kv.delete(k),
  query() {
    const q = { prefix: '', n: 100, c: 0 };
    const api = {
      where: (_f, cond) => ((q.prefix = cond.prefix), api),
      limit: (n) => ((q.n = n), api),
      cursor: (c) => ((q.c = Number(c)), api),
      getMany: async () => {
        const keys = [...kv.keys()].filter((k) => k.startsWith(q.prefix)).sort();
        const page = keys.slice(q.c, q.c + q.n);
        return { results: page.map((key) => ({ key, value: structuredClone(kv.get(key)) })), nextCursor: q.c + q.n < keys.length ? String(q.c + q.n) : undefined };
      }
    };
    return api;
  }
};
setKvs(fakeKvs, (prefix) => ({ prefix }));

/* ------------------------------------------------------- fake products */
const SITE = 'https://acme.atlassian.net';
const adfDoc = (text) => ({ type: 'doc', version: 1, content: text.split('\n').map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const status = (name, key) => ({ name, statusCategory: { key } });
const issues = {
  'ENG-1': { id: '10001', key: 'ENG-1', fields: { summary: 'ECO: Replace battery connector BC-X200 with BC-Y350 on ES-300 pack', labels: ['eco'], issuetype: { name: 'Task', subtask: false }, status: status('In Progress', 'indeterminate'), project: { key: 'ENG', projectTypeKey: 'software' }, description: adfDoc('Current part: BC-X200\nProposed part: BC-Y350\nFootprint +1.2 mm (fit). Rating 40 A -> 60 A.') } },
  'ENG-2': { id: '10002', key: 'ENG-2', fields: { summary: 'ECO: Change BC-X200 plating from tin to gold flash', labels: ['eco'], issuetype: { name: 'Task' }, status: status('To Do', 'new'), project: { key: 'ENG' }, description: adfDoc('Current part: BC-X200') } },
  'ENG-3': { id: '10003', key: 'ENG-3', fields: { summary: 'PO-44817: 5,000 pcs BC-X200 battery connector — Voltix Interconnect Ltd.', labels: ['supplier-order'], issuetype: { name: 'Task' }, status: status('Open', 'new'), project: { key: 'ENG' }, assignee: { accountId: 'u-buyer', displayName: 'Pat Buyer' }, duedate: '2026-12-26', description: adfDoc('Quantity: 5,000 pcs of BC-X200') } }
};
const pages = {
  101: { id: '101', title: 'SOP-ASM-014 Battery Pack Final Assembly', spaceId: '9', authorId: 'u-owner', ownerId: 'u-owner', version: { number: 3, createdAt: '2026-11-01T00:00:00Z' }, body: { storage: { value: '<h2>Procedure</h2><table><tbody><tr><td><p>4.3</p></td><td><p>Crimp leads into the BC-X200 housing.</p></td><td><p>Pull test 50 N</p></td></tr></tbody></table><p>High voltage: wear PPE, ESD strap. Torque 0.45 N·m.</p>' } }, _links: { webui: '/spaces/MFG/pages/101', base: `${SITE}/wiki` } },
  102: { id: '102', title: 'BOM — ES-300 Battery Pack Rev C', spaceId: '9', authorId: 'u-owner2', version: { number: 1 }, body: { storage: { value: '<table><tbody><tr><td><p>30</p></td><td><p>BC-X200</p></td><td><p>Battery connector</p></td><td><p>2</p></td></tr></tbody></table>' } }, _links: { webui: '/spaces/MFG/pages/102', base: `${SITE}/wiki` } }
};
let nextIssue = 20;
let nextComment = 500;
let nextPage = 0;
const created = [];
const calls = [];

const res = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: String(status),
  headers: { get: () => null },
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
  json: async () => body
});

function searchJql(jql) {
  if (jql.includes('rippleguard-approval')) return created.filter((i) => i.fields.parent?.key === 'ENG-1' || i.linkedTo === 'ENG-1');
  if (jql.includes('text ~')) return [issues['ENG-2'], issues['ENG-3']];
  const m = jql.match(/key in \(([^)]+)\)/);
  if (m) return m[1].split(',').map((k) => issues[k.trim()] || created.find((c) => c.key === k.trim())).filter(Boolean);
  return [];
}

setTransport(async (product, as, r, init) => {
  const url = r.value;
  const [path] = url.split('?');
  const method = init.method;
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push(`${as} ${method} ${path}`);
  if (method === 'DELETE') return res(204);
  if (path === '/rest/api/3/serverInfo') return res(200, { baseUrl: SITE });
  if (path === '/rest/api/3/myself') return res(200, { accountId: 'app-user', displayName: 'RippleGuard' });
  if (path === '/rest/api/3/search/jql') return res(200, { issues: searchJql(body.jql) });
  if (path === '/rest/api/3/search/approximate-count') return res(200, { count: 4 });
  let m;
  if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/properties\/rippleguard-eco$/))) return method === 'GET' ? res(404, { errorMessages: ['not found'] }) : res(200);
  if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/remotelink$/))) return method === 'GET' ? res(200, []) : res(201, { id: 1 });
  if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/comment$/))) return res(201, { id: 'c1' });
  if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/))) {
    const i = issues[m[1]] || created.find((c) => c.key === m[1]);
    return i ? res(200, i) : res(404, { errorMessages: ['Issue does not exist'] });
  }
  if (path === '/rest/api/3/issue/createmeta/ENG/issuetypes') return res(200, { issueTypes: [{ id: '10100', name: 'Task', subtask: false }, { id: '10101', name: 'Sub-task', subtask: true }] });
  if (path === '/rest/api/3/issue' && method === 'POST') {
    const key = `ENG-${nextIssue++}`;
    created.push({ id: String(1000 + nextIssue), key, fields: { ...body.fields, status: status('To Do', 'new'), assignee: body.fields.assignee ? { accountId: body.fields.assignee.accountId, displayName: 'Approver' } : null } });
    return res(201, { id: String(1000 + nextIssue), key });
  }
  if ((m = path.match(/^\/rest\/api\/3\/status\/(\w+)$/))) return res(200, { id: m[1], name: m[1] === '3' ? 'Done' : 'In Review' });
  if (path === '/rest/api/3/permissions/check') return res(200, { projectPermissions: [{ permission: 'BROWSE_PROJECTS', issues: body.projectPermissions[0].issues.filter((id) => id !== 10002) }] });
  if ((m = path.match(/^\/rest\/api\/3\/user$/))) return res(200, { accountId: 'x', displayName: url.includes('u-owner2') ? 'Bo BOM' : 'Olivia Owner' });
  if (path === '/wiki/rest/api/search') {
    return res(200, {
      _links: { base: `${SITE}/wiki` },
      results: Object.values(pages).map((p) => ({ content: { id: p.id, type: 'page', title: p.title, space: { key: 'MFG', name: 'Manufacturing' }, version: { number: p.version.number, when: '2026-11-01' }, _links: { webui: p._links.webui } }, excerpt: `... @@@hl@@@BC-X200@@@endhl@@@ ...` }))
    });
  }
  if ((m = path.match(/^\/wiki\/api\/v2\/pages\/(\d+)$/))) return pages[m[1]] ? res(200, pages[m[1]]) : res(404);
  if (path === '/wiki/api/v2/footer-comments') return res(200, { id: String(nextComment++), version: { number: 1 } });
  if (path === '/wiki/api/v2/pages' && method === 'POST') {
    const id = String(900 + nextPage++);
    return res(200, { id, title: body.title, spaceId: body.spaceId, _links: { webui: `/spaces/MFG/pages/${id}`, base: `${SITE}/wiki` } });
  }
  if (path === '/rest/api/3/project/ENG') return res(200, { key: 'ENG', id: '1' });
  if (path === '/wiki/api/v2/spaces/9') return res(200, { id: '9', key: 'MFG', name: 'Manufacturing', type: 'global' });
  if ((m = path.match(/^\/wiki\/rest\/api\/content\/(\d+)\/permission\/check$/))) return res(200, { hasPermission: m[1] !== '102' });
  return res(404, { message: `fake: no route ${method} ${url}` });
});

setGraphTransport(async (query) => {
  if (query.includes('echo')) return res(200, { data: { echo: 'ok' } });
  if (query.includes('confluencePageLinkedConfluencePages')) return res(200, { data: { confluencePageLinkedConfluencePages: { edges: [{ node: { __typename: 'ConfluencePage', id: 'ari:cloud:confluence:abc:page/103', title: 'SPEC-ELC-031 Connector Specification', webUrl: `${SITE}/wiki/spaces/MFG/pages/103` } }] } } });
  return res(200, { data: null, errors: [{ message: 'Cannot query field' }] });
});

setChat(async () => ({ choices: [{ message: { content: [{ type: 'text', text: 'LLM narrative: replacing BC-X200 ripples into the SOP and an open PO.' }] } }] }));

/* ----------------------------------------------------------------- flow */
const CLOUD = '1a2b3c4d-0000-1111-2222-333344445555';
const a = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user', cloudId: CLOUD });
console.log('analysis:', { risk: a.risk.score, band: a.risk.band, class: a.classification.changeClass, docs: a.impacts.documents.map((d) => `${d.title} [${d.docKind}/${d.source}/d${d.depth}]`), tickets: a.impacts.tickets.map((t) => `${t.key}:${t.kind}:${t.qty}`), conflicts: a.impacts.conflicts.map((c) => c.key), depts: a.departments.filter((d) => d.required).map((d) => `${d.id}->${d.approver?.displayName || '-'}`), twg: a.sources.teamworkGraph, narrativeSource: a.narrativeSource, warnings: a.warnings });
assert.equal(a.impacts.conflicts[0].key, 'ENG-2');
assert.equal(a.impacts.tickets[0].kind, 'supplier-order');
assert.ok(a.impacts.documents.some((d) => d.depth === 2 && d.source === 'teamwork-graph'));
assert.ok(a.impacts.documents.find((d) => d.id === '101').matches.length > 0);
assert.equal(a.narrativeSource, 'llm');
assert.ok(a.graph.nodes.length > 3);

const gate0 = await evaluateGate('ENG-1', { as: 'user' });
assert.equal(gate0.state, 'blocked');

const ap = await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
console.log('approvals:', ap.created.map((x) => `${x.key} ${x.departmentLabel}`), 'gate', ap.gate.state);
assert.ok(ap.created.length > 0);
const ap2 = await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
assert.equal(ap2.created.length, 0, 'idempotent');

const rl = await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
console.log('redlines:', rl.posted.map((p) => `${p.title}:${p.changes}`), 'skipped', rl.skipped.map((s) => s.reason));
const rl2 = await postRedlines({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
assert.equal(rl2.posted.length, 0, 'redlines idempotent');

const rep = await publishReport({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
console.log('report:', rep.title, rep.url);

const blocked = await productionGate({ issue: { id: '10001', key: 'ENG-1' }, transition: { to: { id: '3' } }, user: { accountId: 'u-eng' }, context: { cloudId: CLOUD } });
console.log('gate (pending):', blocked);
assert.equal(blocked.result, false);
const other = await productionGate({ issue: { id: '10001', key: 'ENG-1' }, transition: { to: { id: '5' } } });
assert.equal(other.result, true, 'non-gated status passes');

for (const c of created) c.fields.status = status('Done', 'done');
const passed = await productionGate({ issue: { id: '10001', key: 'ENG-1' }, transition: { to: { id: '3' } }, user: { accountId: 'u-eng' } });
console.log('gate (all done):', passed);
assert.equal(passed.result, true);

const chk = await checkChangeImpact({ partNumber: 'bc-x200' }, { accountId: 'u-eng' });
console.log('check-change-impact:', chk.summary);
assert.equal(chk.onHold, true);
const chk2 = await checkChangeImpact({ partNumber: 'BC-Y350' }, {});
console.log('check proposed:', chk2.summary);
const holds = await listActiveEcoHolds({ limit: 5 }, {});
console.log('holds:', holds.summary);
const gs = await getEcoGateStatus({ context: { jira: { issueKey: 'ENG-1' } } }, { accountId: 'u-eng' });
console.log('gate status:', gs.summary);

const { events, verification } = await getLedgerWithVerification('ENG-1');
console.log('ledger:', events.map((e) => `${e.seq}:${e.type}`).join(' '), verification);
assert.equal(verification.valid, true);

// App mode: the initiating user cannot see ENG-2 (permission check) nor page 102
const appRun = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'app' });
assert.equal(appRun.impacts.conflicts.length, 0);
assert.ok(!appRun.impacts.documents.some((d) => d.id === '102'));
console.log('app-mode filtered warnings:', appRun.warnings);

const sim = await simulate({ currentPart: 'BC-X200', proposedPart: 'BC-Y350', description: 'Higher current rating 60 A, footprint +1.2 mm' }, 'u-eng', { mode: 'user', cloudId: CLOUD });
console.log('simulation:', sim.mode, sim.risk.score, sim.delay.days);

assert.equal(labelJustAdded({ changelog: { items: [{ field: 'labels', fromString: 'eco', toString: 'eco rippleguard' }] } }, 'rippleguard'), true);
assert.equal(labelJustAdded({ changelog: { items: [{ field: 'labels', fromString: 'rippleguard', toString: 'eco rippleguard' }] } }, 'rippleguard'), false);
console.log('holds stored:', (await listHolds()).length);

const { seedSample, resetSample, getSampleStatus } = await import('../src/services/seeder.js');
const seeded = await seedSample({ projectKey: 'ENG', spaceId: '9' }, 'u-eng');
console.log('seed:', seeded.ecoKey, seeded.created.pages.length, 'pages', seeded.created.tickets.map((t) => t.key), seeded.warnings);
assert.equal(seeded.created.pages.length, 5);
assert.equal((await getSampleStatus()).seeded, true);
const reset = await resetSample();
console.log('reset:', reset);
assert.equal((await getSampleStatus()).seeded, false);
console.log('\nSMOKE OK');
