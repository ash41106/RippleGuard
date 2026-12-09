// Dev-only mock backend. Loaded lazily by api.js when the UI runs outside Forge
// (plain browser tab), so `npm run dev` renders realistic screens for screenshots.
// Shapes follow docs/ARCHITECTURE.md §3 and §5 exactly.
//
// URL switches:  ?scenario=analyzed (default) | no-analysis | not-eco | ready | tamper | error | empty
//                ?admin=0   (read-only settings)      ?theme=dark|light

const SITE = 'https://rippleguard-demo.atlassian.net';
const WIKI = `${SITE}/wiki/spaces/MFG/pages`;
const params = new URLSearchParams(window.location.search);
const SCENARIO = params.get('scenario') || 'analyzed';
const IS_ADMIN = params.get('admin') !== '0';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (data) => ({ ok: true, data: clone(data) });
const fail = (code, message) => ({ ok: false, error: { code, message } });
const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const now = () => new Date().toISOString();

// ───────────────────────── people ─────────────────────────
const USERS = [
  { accountId: 'acc-priya', displayName: 'Priya Nair', avatarUrl: '' },
  { accountId: 'acc-marco', displayName: 'Marco Rossi', avatarUrl: '' },
  { accountId: 'acc-dana', displayName: 'Dana Kim', avatarUrl: '' },
  { accountId: 'acc-liu', displayName: 'Liu Wei', avatarUrl: '' },
  { accountId: 'acc-sofia', displayName: 'Sofia Alvarez', avatarUrl: '' },
  { accountId: 'acc-tom', displayName: 'Tom Becker', avatarUrl: '' },
  { accountId: 'acc-aisha', displayName: 'Aisha Rahman', avatarUrl: '' },
  { accountId: 'acc-ken', displayName: 'Ken Ito', avatarUrl: '' },
  { accountId: 'acc-elena', displayName: 'Elena Petrova', avatarUrl: '' },
];
const user = (id) => {
  const u = USERS.find((x) => x.accountId === id);
  return u ? { accountId: u.accountId, displayName: u.displayName } : null;
};

// ───────────────────────── config ─────────────────────────
let CONFIG = {
  partNumberPattern: '\\b[A-Z]{1,5}-?[A-Z]?\\d{2,6}[A-Z]?(?:-[A-Z0-9]{1,4})?\\b',
  ecoDetection: { labels: ['eco', 'rippleguard'], issueTypeNames: ['ECO', 'Engineering Change', 'Change Order', 'ECR'], summaryPrefixes: ['ECO', 'ECR'] },
  autopilotLabel: 'rippleguard',
  gatedStatuses: ['Ready for Production', 'Released', 'Done', 'Closed', 'Implemented'],
  requireAnalysisBeforeRelease: true,
  departments: {
    engineering: { label: 'Design Engineering', approvers: [user('acc-sofia')], leadDays: 2 },
    quality: { label: 'Quality', approvers: [user('acc-priya')], leadDays: 3 },
    procurement: { label: 'Procurement', approvers: [user('acc-marco')], leadDays: 5 },
    safety: { label: 'Safety', approvers: [user('acc-dana')], leadDays: 4 },
    manufacturing: { label: 'Manufacturing Engineering', approvers: [user('acc-liu')], leadDays: 3 },
    regulatory: { label: 'Regulatory Affairs', approvers: [user('acc-aisha')], leadDays: 10 },
    documentControl: { label: 'Document Control', approvers: [user('acc-tom')], leadDays: 2 },
  },
  frameworks: ['ISO9001', 'IATF16949'],
  ai: { narratives: true, model: 'claude-haiku-5-5' },
  approvalLabel: 'rippleguard-approval',
};

// ───────────────────────── fake hash chain ─────────────────────────
function fakeSha(str) {
  // Deterministic 64-hex digest (FNV-1a variants); stands in for SHA-256 in the mock.
  let out = '';
  for (let k = 0; k < 8; k++) {
    let h = 0x811c9dc5 ^ (k * 0x9e3779b1);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return out;
}
const canon = (e) => JSON.stringify({ ecoKey: e.ecoKey, seq: e.seq, ts: e.ts, type: e.type, actorAccountId: e.actorAccountId, summary: e.summary, data: e.data });
function appendEvent(list, ecoKey, type, summary, data = {}, ts = now(), actor = 'acc-sofia') {
  const prev = list[list.length - 1];
  const ev = { ecoKey, seq: prev ? prev.seq + 1 : 1, ts, type, actorAccountId: actor, summary, data, prevHash: prev ? prev.hash : '0'.repeat(64) };
  ev.hash = fakeSha(ev.prevHash + canon(ev));
  list.push(ev);
  return ev;
}
function verifyLedger(events) {
  let prevHash = '0'.repeat(64);
  for (const e of events) {
    if (e.prevHash !== prevHash || fakeSha(e.prevHash + canon(e)) !== e.hash) {
      return { valid: false, count: events.length, brokenAt: e.seq, headHash: events[events.length - 1]?.hash || null };
    }
    prevHash = e.hash;
  }
  return { valid: true, count: events.length, brokenAt: null, headHash: events.length ? prevHash : null };
}

// ───────────────────────── scenario data: ENG-42 ─────────────────────────
const ECO_KEY = 'ENG-42';
const ECO_URL = `${SITE}/browse/${ECO_KEY}`;
const ECO_TITLE = 'Replace battery connector BC-X200 with BC-Y350 on ES-300 pack';

const BASE_PROFILE = {
  ecoKey: ECO_KEY,
  title: ECO_TITLE,
  currentPart: 'BC-X200',
  proposedPart: 'BC-Y350',
  additionalParts: ['HSG-220', 'TRM-08A'],
  description:
    'Replace the main HV battery connector BC-X200 (200 A) with BC-Y350 (350 A, positive-latch retention) on the ES-300 battery pack. Field returns show BC-X200 contact resistance drifting above 2 mΩ after thermal cycling. BC-Y350 has a 1.6 mm taller mating height and a different crimp terminal (TRM-08A).',
  productLine: 'ES-300 Scooter',
  changeType: 'design',
  fff: { form: false, fit: true, function: true },
  interchangeable: false,
  safetyCritical: true,
  regulated: true,
  regulatoryFrameworks: ['ISO9001', 'IATF16949'],
  effectivity: { type: 'serial', value: 'ES300-25W51-0001' },
  inventory: [
    { location: 'stores', qty: 1200 },
    { location: 'wip', qty: 340 },
    { location: 'finished-goods', qty: 85 },
    { location: 'supplier', qty: 2000 },
    { location: 'field', qty: 4120 },
  ],
  reason: 'Field returns (RMA-2291, RMA-2304): contact resistance drift and connector heating under 180 A peak loads.',
  source: 'profile',
};

const IMPACTS = {
  documents: [
    {
      id: '98305', title: 'SOP-ASM-014 Battery Pack Final Assembly', url: `${WIKI}/98305`, spaceKey: 'MFG', spaceName: 'Manufacturing Ops', docKind: 'sop',
      matches: [
        { part: 'BC-X200', snippet: 'Step 7: Seat BC-X200 main connector and torque M5 screws to 4.5 N·m' },
        { part: 'BC-X200', snippet: 'Step 9: Perform crimp pull test on BC-X200 terminals (≥ 450 N)' },
        { part: 'BC-X200', snippet: 'Kitting list: BC-X200 ×1, HSG-220 ×1' },
      ],
      safetySignals: ['high voltage', 'torque', 'crimp/pull test'], ownerAccountId: 'acc-liu', ownerName: 'Liu Wei', lastModified: '2026-10-14T09:12:00Z', version: 12, source: 'cql', depth: 1,
    },
    {
      id: '98311', title: 'WI-TST-022 HV Battery EOL Test', url: `${WIKI}/98311`, spaceKey: 'MFG', spaceName: 'Manufacturing Ops', docKind: 'test-procedure',
      matches: [
        { part: 'BC-X200', snippet: 'Contact resistance across BC-X200 must be < 0.5 mΩ at 25 °C' },
        { part: 'BC-X200', snippet: 'Hi-pot 2.5 kV between BC-X200 pins and enclosure' },
      ],
      safetySignals: ['high voltage', 'lithium/battery', 'PPE'], ownerAccountId: 'acc-priya', ownerName: 'Priya Nair', lastModified: '2026-09-02T15:40:00Z', version: 7, source: 'cql', depth: 1,
    },
    {
      id: '98320', title: 'BOM — ES-300 Battery Pack Rev C', url: `${WIKI}/98320`, spaceKey: 'MFG', spaceName: 'Manufacturing Ops', docKind: 'bom',
      matches: [{ part: 'BC-X200', snippet: 'Line 040 · BC-X200 · Connector, HV, 200 A · Qty 1 · Voltix Interconnect' }],
      safetySignals: [], ownerAccountId: 'acc-tom', ownerName: 'Tom Becker', lastModified: '2026-11-20T11:05:00Z', version: 23, source: 'cql', depth: 1,
    },
    {
      id: '98334', title: 'SPEC-ELC-031 HV Connector Specification', url: `${WIKI}/98334`, spaceKey: 'ENG', spaceName: 'Electrical Engineering', docKind: 'spec',
      matches: [{ part: 'BC-X200', snippet: 'Approved connector: BC-X200, rated 200 A continuous, IEC 62133 pack-level' }],
      safetySignals: ['UL/IEC 62133', 'thermal runaway'], ownerAccountId: 'acc-sofia', ownerName: 'Sofia Alvarez', lastModified: '2026-06-30T08:00:00Z', version: 4, source: 'teamwork-graph', depth: 1,
    },
    {
      id: '98341', title: 'WI-ASM-019 HV Terminal Crimping', url: `${WIKI}/98341`, spaceKey: 'MFG', spaceName: 'Manufacturing Ops', docKind: 'work-instruction',
      matches: [{ part: 'HSG-220', snippet: 'Use applicator AP-11 for HSG-220 housing terminals' }],
      safetySignals: ['crimp/pull test', 'ESD'], ownerAccountId: 'acc-liu', ownerName: 'Liu Wei', lastModified: '2026-08-11T13:30:00Z', version: 5, source: 'teamwork-graph', depth: 2,
    },
  ],
  tickets: [
    { key: 'SUP-17', id: '20017', url: `${SITE}/browse/SUP-17`, summary: 'PO-44817 Voltix Interconnect Ltd. — BC-X200 × 5,000', status: 'Awaiting shipment', statusCategory: 'indeterminate', kind: 'supplier-order', projectKey: 'SUP', assigneeAccountId: 'acc-marco', assigneeName: 'Marco Rossi', dueDate: '2026-12-18', matches: [{ part: 'BC-X200' }], source: 'jql' },
    { key: 'SUP-21', id: '20021', url: `${SITE}/browse/SUP-21`, summary: 'Request: BC-Y350 PPAP samples (Level 3) from Voltix', status: 'Waiting for supplier', statusCategory: 'new', kind: 'jsm-request', projectKey: 'SUP', assigneeAccountId: 'acc-marco', assigneeName: 'Marco Rossi', dueDate: '2026-12-12', matches: [{ part: 'BC-Y350' }], source: 'jsm' },
    { key: 'ENG-38', id: '10038', url: `${SITE}/browse/ENG-38`, summary: 'Pilot build: ES-300 lot 51 (480 packs)', status: 'In Progress', statusCategory: 'indeterminate', kind: 'work-item', projectKey: 'ENG', assigneeAccountId: 'acc-liu', assigneeName: 'Liu Wei', dueDate: '2026-12-15', matches: [{ part: 'BC-X200' }], source: 'jql' },
  ],
  conflicts: [
    { key: 'ENG-50', url: `${SITE}/browse/ENG-50`, summary: 'Change BC-X200 contact plating from tin to silver', status: 'In Review', sharedParts: ['BC-X200'] },
  ],
  people: [
    { accountId: 'acc-liu', displayName: 'Liu Wei', roles: ['SOP owner', 'ticket assignee'], source: 'confluence' },
    { accountId: 'acc-priya', displayName: 'Priya Nair', roles: ['SOP owner', 'configured approver'], source: 'config' },
    { accountId: 'acc-marco', displayName: 'Marco Rossi', roles: ['ticket assignee', 'configured approver'], source: 'jira' },
    { accountId: 'acc-dana', displayName: 'Dana Kim', roles: ['configured approver'], source: 'config' },
    { accountId: 'acc-sofia', displayName: 'Sofia Alvarez', roles: ['spec owner', 'configured approver'], source: 'teamwork-graph' },
  ],
};

const DEPARTMENTS = [
  { id: 'engineering', label: 'Design Engineering', required: true, reason: 'Class I design change: fit (mating height +1.6 mm) and function (200 A → 350 A).', approver: { ...user('acc-sofia'), source: 'config' }, leadDays: 2 },
  { id: 'quality', label: 'Quality', required: true, reason: 'Class I change requires FAI and updated EOL test limits in WI-TST-022.', approver: { ...user('acc-priya'), source: 'config' }, leadDays: 3 },
  { id: 'procurement', label: 'Procurement', required: true, reason: 'Open PO-44817 (SUP-17) for 5,000 × BC-X200 with Voltix Interconnect Ltd.; PPAP for BC-Y350.', approver: { ...user('acc-marco'), source: 'ticket-assignee' }, leadDays: 5 },
  { id: 'safety', label: 'Safety', required: true, reason: 'Safety-critical HV connector; high-voltage, torque and crimp pull-test steps change.', approver: { ...user('acc-dana'), source: 'config' }, leadDays: 4 },
  { id: 'manufacturing', label: 'Manufacturing Engineering', required: true, reason: 'SOP-ASM-014 assembly steps, tooling (crimp applicator) and torque values change.', approver: { ...user('acc-liu'), source: 'doc-owner' }, leadDays: 3 },
  { id: 'documentControl', label: 'Document Control', required: false, reason: '5 controlled documents need a revision; covered by SOP redlines.', approver: { ...user('acc-tom'), source: 'config' }, leadDays: 2 },
  { id: 'regulatory', label: 'Regulatory Affairs', required: false, reason: 'No ISO 13485 / QMSR framework in scope; IATF 16949 handled by Quality via PPAP.', approver: null, leadDays: 10 },
];

const RISK = {
  score: 78,
  band: 'critical',
  factors: [
    { id: 'safety', label: 'Safety-critical part', points: 20, detail: 'HV pack connector; 3 safety signals in SOP-ASM-014 (high voltage, torque, crimp/pull test).' },
    { id: 'interchangeability', label: 'Not interchangeable', points: 15, detail: 'BC-Y350 is not drop-in: +1.6 mm mating height and new crimp terminal TRM-08A (fit).' },
    { id: 'function', label: 'Function change', points: 12, detail: 'Current rating 200 A → 350 A; EOL contact-resistance limit must be re-validated.' },
    { id: 'documents', label: 'Controlled documents affected', points: 10, detail: '5 documents reference the parts (2 SOP/WI with high-voltage steps, 1 BOM, 1 spec).' },
    { id: 'supply', label: 'Open supplier orders', points: 8, detail: 'PO-44817 (SUP-17): 5,000 × BC-X200 awaiting shipment from Voltix Interconnect Ltd.' },
    { id: 'conflict', label: 'Conflicting ECO', points: 8, detail: 'ENG-50 (plating change) is open on the same part BC-X200.' },
    { id: 'regulated', label: 'Regulated framework', points: 5, detail: 'IATF 16949 in scope: PPAP resubmission required for BC-Y350.' },
  ],
};

const DELAY = {
  days: 19,
  criticalPath: [
    { step: 'Department approvals (Procurement, longest lead)', days: 5 },
    { step: 'SOP / WI revisions (4 documents)', days: 4 },
    { step: 'Supplier PPAP (IATF 16949)', days: 10 },
  ],
  parallel: [
    { step: 'Safety review', days: 4 },
    { step: 'Quality review', days: 3 },
    { step: 'Manufacturing review', days: 3 },
    { step: 'Design Engineering review', days: 2 },
    { step: 'First Article Inspection', days: 7 },
  ],
};

const CLASSIFICATION = {
  changeClass: 'I',
  category: 'design (fit + function)',
  requalification: ['FAI', 'PPAP'],
  rationale: [
    'Fit changes: BC-Y350 mating height differs by +1.6 mm.',
    'Function changes: current rating rises from 200 A to 350 A.',
    'Part is not interchangeable with BC-X200.',
    'Safety-critical HV component on the ES-300 battery pack.',
    'IATF 16949 in scope and design change → PPAP required.',
  ],
};

const DISPOSITION = {
  effectivity: {
    type: 'serial',
    value: 'ES300-25W51-0001',
    advice: 'Hard cut-in at pack serial ES300-25W51-0001. Do not mix BC-X200 and BC-Y350 within a lot; quarantine BC-X200 stock at the line on approval.',
  },
  items: [
    { location: 'stores', qty: 1200, recommendation: 'scrap', rationale: 'Safety-critical and not interchangeable: no compliant use for BC-X200 after cut-in.' },
    { location: 'wip', qty: 340, recommendation: 'rework', rationale: 'Packs before HV test can be reworked to BC-Y350 with the TRM-08A crimp (~25 min/pack).' },
    { location: 'finished-goods', qty: 85, recommendation: 'rework', rationale: 'Hold shipment; rework and re-run WI-TST-022 EOL test before release.' },
    { location: 'supplier', qty: 2000, recommendation: 'return-to-vendor', rationale: 'Open PO-44817: cancel the balance and return shipped-not-received stock to Voltix.' },
    { location: 'field', qty: 4120, recommendation: 'use-as-is', rationale: 'No field failure above threshold; retrofit BC-Y350 at the next scheduled service (field notice FN-ES300-07).' },
  ],
};

function complianceFor(ev) {
  return [
    { framework: 'ISO9001', clause: '8.5.6', title: 'Control of changes', obligation: 'Review and control changes for production; retain documented information describing the review, authorizing persons and actions.', evidence: ev.analyzed ? ['Impact analysis', 'Hash-chained ledger'] : [], status: ev.analyzed && ev.approvalsComplete ? 'met' : 'pending' },
    { framework: 'ISO9001', clause: '8.3.6', title: 'Design and development changes', obligation: 'Identify, review and control design changes, including their impact on constituent parts and delivered products.', evidence: ev.analyzed ? ['Blast-radius analysis', 'Change class I rationale'] : [], status: ev.analyzed ? 'met' : 'pending' },
    { framework: 'ISO9001', clause: '7.5.3', title: 'Control of documented information', obligation: 'Controlled documents (SOP, WI, BOM) are updated, approved and versioned.', evidence: ev.redlinesPosted ? ['SOP redlines posted'] : [], status: ev.redlinesPosted ? 'met' : 'pending' },
    { framework: 'ISO9001', clause: '8.4.3', title: 'Information for external providers', obligation: 'Communicate the changed requirements to Voltix Interconnect Ltd. before purchase.', evidence: ev.approvalsCreated ? ['Procurement approval sub-task'] : [], status: ev.approvalsComplete ? 'met' : 'pending' },
    { framework: 'IATF16949', clause: '8.3.6.1', title: 'Design change — supplemental', obligation: 'Validate design changes against customer requirements; obtain approval before production implementation.', evidence: ev.approvalsCreated ? ['Approval sub-tasks'] : [], status: ev.approvalsComplete ? 'met' : 'pending' },
    { framework: 'IATF16949', clause: '8.5.6.1', title: 'Control of changes — supplemental', obligation: 'Verify and validate changes (PPAP) and keep evidence of the risk analysis.', evidence: ev.reportPublished ? ['Audit report'] : [], status: ev.reportPublished && ev.approvalsComplete ? 'met' : 'pending' },
  ];
}

// ───────────────────────── graph builder (mirror of src/domain/graph.js) ─────────────────────────
function buildGraph(a) {
  const nodes = [];
  const edges = [];
  const ecoId = `eco:${a.ecoKey || 'simulation'}`;
  nodes.push({ id: ecoId, type: 'eco', label: a.ecoKey || 'What-if', sublabel: a.profile.title || 'Simulated change', color: 'green', url: a.ecoKey ? `${SITE}/browse/${a.ecoKey}` : null, severity: 1, meta: { risk: `${a.risk.score} (${a.risk.band})`, class: `Class ${a.classification.changeClass}` } });
  const partIds = {};
  a.parts.all.forEach((p) => {
    const id = `part:${p}`;
    partIds[p] = id;
    const role = p === a.parts.current ? 'current' : p === a.parts.proposed ? 'proposed' : 'related';
    nodes.push({ id, type: 'part', label: p, sublabel: role === 'current' ? 'Current part' : role === 'proposed' ? 'Proposed part' : 'Related part', color: 'gray', url: null, severity: role === 'current' ? 0.6 : 0.35, meta: { role } });
    edges.push({ source: ecoId, target: id, label: role === 'current' ? 'replaces' : role === 'proposed' ? 'introduces' : 'touches' });
  });
  const anchor = (parts) => partIds[parts.find((p) => partIds[p])] || partIds[a.parts.current] || ecoId;
  a.impacts.documents.forEach((d) => {
    const id = `doc:${d.id}`;
    nodes.push({ id, type: 'document', label: d.title.split(' ')[0], sublabel: d.title, color: 'red', url: d.url, severity: Math.min(1, 0.45 + d.safetySignals.length * 0.15 + (d.docKind === 'sop' ? 0.1 : 0)), meta: { kind: d.docKind, matches: d.matches.length, 'safety signals': d.safetySignals, space: d.spaceName, owner: d.ownerName, version: `v${d.version}`, found: d.source === 'teamwork-graph' ? 'Teamwork Graph' : 'CQL search' } });
    edges.push({ source: anchor(d.matches.map((m) => m.part)), target: id, label: 'referenced in' });
  });
  a.impacts.tickets.forEach((t) => {
    const id = `ticket:${t.key}`;
    nodes.push({ id, type: 'ticket', label: t.key, sublabel: t.summary, color: 'yellow', url: t.url, severity: t.kind === 'supplier-order' ? 0.75 : 0.45, meta: { status: t.status, kind: t.kind, assignee: t.assigneeName, due: t.dueDate } });
    edges.push({ source: anchor(t.matches.map((m) => m.part)), target: id, label: 'open work' });
  });
  a.departments.filter((d) => d.required && d.approver).forEach((d) => {
    const id = `approver:${d.id}`;
    nodes.push({ id, type: 'approver', label: d.approver.displayName, sublabel: d.label, color: 'blue', url: null, severity: 0.4, meta: { department: d.label, 'lead time': `${d.leadDays} days`, reason: d.reason } });
    edges.push({ source: ecoId, target: id, label: 'must approve' });
  });
  a.impacts.conflicts.forEach((c) => {
    const id = `conflict:${c.key}`;
    nodes.push({ id, type: 'conflict', label: c.key, sublabel: c.summary, color: 'purple', url: c.url, severity: 0.8, meta: { status: c.status, 'shared parts': c.sharedParts } });
    edges.push({ source: ecoId, target: id, label: 'conflicts with' });
    c.sharedParts.forEach((p) => partIds[p] && edges.push({ source: partIds[p], target: id, label: 'also changed by' }));
  });
  return { nodes, edges };
}

function makeAnalysis(profile, { mode = 'analysis', narrativeSource = 'llm' } = {}) {
  const a = {
    id: `an-${Date.now().toString(36)}`,
    ecoKey: mode === 'analysis' ? ECO_KEY : null,
    createdAt: now(),
    initiatorAccountId: 'acc-sofia',
    mode,
    profile: clone(profile),
    parts: { current: profile.currentPart, proposed: profile.proposedPart, all: [profile.currentPart, profile.proposedPart, ...(profile.additionalParts || [])].filter(Boolean) },
    classification: clone(CLASSIFICATION),
    impacts: clone(IMPACTS),
    departments: clone(DEPARTMENTS),
    risk: clone(RISK),
    delay: clone(DELAY),
    disposition: clone(DISPOSITION),
    compliance: complianceFor({ analyzed: true }),
    narrative:
      'Replacing BC-X200 with BC-Y350 is a Class I change: the new connector is not interchangeable (+1.6 mm mating height, new crimp terminal) and raises the rating from 200 A to 350 A on a safety-critical high-voltage path. Five controlled documents reference the affected parts, led by SOP-ASM-014 Battery Pack Final Assembly and WI-TST-022 HV Battery EOL Test, both of which contain high-voltage and torque steps that must be redlined. Procurement must act first: PO-44817 with Voltix Interconnect Ltd. still has 5,000 × BC-X200 open. ENG-50 is changing the plating of the same connector — align or merge it before release. Expect about 19 days to production, driven by the IATF 16949 PPAP for BC-Y350.',
    narrativeSource,
    sources: {
      teamworkGraph: { status: 'ok', count: 2, detail: 'Linked pages and remote links via curated queries' },
      cql: { count: 3 },
      jql: { count: 2 },
      jsm: { count: 1 },
    },
    warnings: [
      'ENG-50 is an open ECO on BC-X200. RippleGuard does not block on conflicts, but both changes should be sequenced.',
      'WI-ASM-019 HV Terminal Crimping was found through a linked page (depth 2); confirm it is in scope.',
      '1 Confluence page could not be checked for permissions and was hidden.',
    ],
  };
  a.graph = buildGraph(a);
  return a;
}

// ───────────────────────── mutable state ─────────────────────────
const state = {
  isEco: SCENARIO !== 'not-eco',
  profile: SCENARIO === 'not-eco' ? null : clone(BASE_PROFILE),
  analysis: null,
  approvals: [],
  ledger: [],
  redlinesPosted: false,
  reportPublished: false,
  sample: { seeded: SCENARIO !== 'empty', manifest: null },
};

const APPROVAL_KEYS = { engineering: 'ENG-51', quality: 'ENG-52', procurement: 'ENG-53', safety: 'ENG-54', manufacturing: 'ENG-55' };
function buildApprovals(doneFor = []) {
  return DEPARTMENTS.filter((d) => d.required).map((d) => ({
    key: APPROVAL_KEYS[d.id],
    url: `${SITE}/browse/${APPROVAL_KEYS[d.id]}`,
    department: d.id,
    departmentLabel: d.label,
    assignee: d.approver ? { accountId: d.approver.accountId, displayName: d.approver.displayName } : null,
    status: doneFor.includes(d.id) ? 'Done' : d.id === 'quality' ? 'In Progress' : 'To Do',
    done: doneFor.includes(d.id),
  }));
}

if (SCENARIO !== 'no-analysis' && SCENARIO !== 'not-eco') {
  state.analysis = makeAnalysis(BASE_PROFILE);
  const day = (d, h = 9) => new Date(Date.UTC(2026, 11, d, h, 14, 0)).toISOString();
  appendEvent(state.ledger, ECO_KEY, 'PROFILE_UPDATED', 'ECO profile saved: BC-X200 → BC-Y350 (design, fit + function)', { fff: BASE_PROFILE.fff }, day(2, 10));
  appendEvent(state.ledger, ECO_KEY, 'ECO_ANALYZED', 'Impact analysis: risk 78 (critical), Class I, 5 documents, 3 tickets, 1 conflict', { risk: 78, delayDays: 19 }, day(3, 9));
  appendEvent(state.ledger, ECO_KEY, 'GATE_BLOCKED', 'Transition to "Ready for Production" blocked: approvals not created', { target: 'Ready for Production' }, day(3, 16), 'acc-liu');
  if (SCENARIO === 'ready' || SCENARIO === 'tamper') {
    state.approvals = buildApprovals(SCENARIO === 'ready' ? ['engineering', 'quality', 'procurement', 'safety', 'manufacturing'] : ['engineering', 'safety']);
    appendEvent(state.ledger, ECO_KEY, 'APPROVALS_CREATED', '5 approval sub-tasks created (ENG-51 … ENG-55)', { keys: state.approvals.map((a) => a.key) }, day(4, 9));
    appendEvent(state.ledger, ECO_KEY, 'REDLINES_POSTED', 'Redlines posted on 4 SOP/WI pages (9 changes)', { pages: 4 }, day(4, 11));
    state.redlinesPosted = true;
    state.approvals.filter((a) => a.done).forEach((a, i) => appendEvent(state.ledger, ECO_KEY, 'APPROVAL_COMPLETED', `${a.departmentLabel} approved by ${a.assignee.displayName}`, { key: a.key }, day(4, 13 + i), a.assignee.accountId));
    if (SCENARIO === 'ready') appendEvent(state.ledger, ECO_KEY, 'GATE_PASSED', 'Release gate passed: all 5 approvals done', {}, day(5, 8));
  }
  if (SCENARIO === 'tamper') state.ledger[2].summary = 'Transition allowed'; // edited after hashing
  state.analysis.compliance = complianceFor({ analyzed: true, approvalsCreated: state.approvals.length > 0, approvalsComplete: state.approvals.length > 0 && state.approvals.every((a) => a.done), redlinesPosted: state.redlinesPosted, reportPublished: false });
}

function gate() {
  if (!state.isEco) return { state: 'not-eco', reasons: [], pending: [] };
  const reasons = [];
  if (!state.analysis) reasons.push('No impact analysis exists yet (required before release).');
  const pending = state.approvals.filter((a) => !a.done);
  if (state.analysis && state.approvals.length === 0) reasons.push(`Approval sub-tasks have not been created (${DEPARTMENTS.filter((d) => d.required).length} departments required).`);
  pending.forEach((a) => reasons.push(`${a.departmentLabel} approval ${a.key} is "${a.status}" (assignee: ${a.assignee ? a.assignee.displayName : 'unassigned'}).`));
  const conflicts = state.analysis ? state.analysis.impacts.conflicts : [];
  conflicts.forEach((c) => reasons.push(`Warning only: conflicting ECO ${c.key} is open on ${c.sharedParts.join(', ')}.`));
  const blocking = reasons.filter((r) => !r.startsWith('Warning only'));
  return { state: blocking.length ? 'blocked' : 'ready', reasons, pending };
}

function evidence() {
  return { analyzed: !!state.analysis, approvalsCreated: state.approvals.length > 0, approvalsComplete: state.approvals.length > 0 && state.approvals.every((a) => a.done), redlinesPosted: state.redlinesPosted, reportPublished: state.reportPublished };
}
function refreshCompliance() {
  if (state.analysis) state.analysis.compliance = complianceFor(evidence());
}

function ledgerSummary() {
  const v = verifyLedger(state.ledger);
  const last = state.ledger[state.ledger.length - 1];
  return { count: state.ledger.length, valid: v.valid, brokenAt: v.brokenAt, lastType: last?.type || null, lastTs: last?.ts || null, headHash: v.headHash };
}

// ───────────────────────── simulation ─────────────────────────
function simulate(input) {
  const cur = (input.currentPart || '').trim().toUpperCase();
  const prop = (input.proposedPart || '').trim().toUpperCase() || null;
  if (!cur) return fail('VALIDATION', 'Current part number is required.');
  const known = cur === 'BC-X200';
  const fff = input.fff || { form: false, fit: false, function: false };
  const profile = {
    ...clone(BASE_PROFILE),
    ecoKey: null,
    title: `What-if: ${cur}${prop ? ` → ${prop}` : ''}`,
    currentPart: cur,
    proposedPart: prop,
    additionalParts: known ? ['HSG-220'] : [],
    description: input.description || '',
    productLine: input.productLine || null,
    changeType: input.changeType || 'design',
    fff,
    interchangeable: input.interchangeable ?? null,
    safetyCritical: !!input.safetyCritical,
    regulated: !!input.regulated,
    source: 'inferred',
  };
  const a = makeAnalysis(profile, { mode: 'simulation', narrativeSource: 'template' });
  if (!known) {
    a.impacts.documents = a.impacts.documents.slice(0, 2).map((d, i) => ({ ...d, id: `${d.id}${i}`, title: i === 0 ? `SOP-ASM-031 Sub-assembly using ${cur}` : `WI-TST-040 Functional test — ${cur}`, matches: [{ part: cur, snippet: `Install ${cur} per drawing DWG-${cur}` }], safetySignals: input.safetyCritical ? ['torque'] : [] }));
    a.impacts.tickets = [{ ...IMPACTS.tickets[0], key: 'SUP-24', url: `${SITE}/browse/SUP-24`, summary: `PO-45102 — ${cur} × 1,500`, matches: [{ part: cur }] }];
    a.impacts.conflicts = [];
    a.warnings = ['Teamwork Graph returned no linked pages for this part.'];
    a.sources.teamworkGraph = { status: 'empty', count: 0, detail: 'No linked pages' };
    a.sources.cql = { count: 2 };
    a.sources.jql = { count: 1 };
  }
  // Recompute risk from the form so the simulator feels live.
  const nDocs = a.impacts.documents.length;
  const factors = [];
  if (profile.safetyCritical) factors.push({ id: 'safety', label: 'Safety-critical part', points: 20, detail: 'Marked safety-critical; safety owners must sign off.' });
  if (profile.interchangeable === false) factors.push({ id: 'interchangeability', label: 'Not interchangeable', points: 15, detail: 'Old and new parts cannot be mixed; stock must be dispositioned.' });
  if (profile.interchangeable === null) factors.push({ id: 'interchangeability', label: 'Interchangeability unknown', points: 7, detail: 'Unknown interchangeability is scored as a partial risk.' });
  if (fff.function) factors.push({ id: 'function', label: 'Function change', points: 12, detail: 'Performance, rating or material changes the function.' });
  if (fff.form || fff.fit) factors.push({ id: 'fit', label: fff.form && fff.fit ? 'Form and fit change' : fff.form ? 'Form change' : 'Fit change', points: fff.form && fff.fit ? 10 : 6, detail: 'Dimensions or interfaces change; tooling and fixtures may be affected.' });
  factors.push({ id: 'documents', label: 'Controlled documents affected', points: Math.min(12, nDocs * 2), detail: `${nDocs} documents reference ${cur}.` });
  if (a.impacts.tickets.length) factors.push({ id: 'supply', label: 'Open supplier orders', points: 8, detail: a.impacts.tickets.map((t) => t.summary).join('; ') });
  if (a.impacts.conflicts.length) factors.push({ id: 'conflict', label: 'Conflicting ECO', points: 8, detail: 'ENG-50 is open on the same part.' });
  if (profile.regulated) factors.push({ id: 'regulated', label: 'Regulated framework', points: 5, detail: 'Change falls under a regulated quality system.' });
  const score = Math.max(0, Math.min(100, factors.reduce((s, f) => s + f.points, 0)));
  a.risk = { score, band: score < 25 ? 'low' : score < 50 ? 'medium' : score < 75 ? 'high' : 'critical', factors };
  const classI = fff.form || fff.fit || fff.function || profile.interchangeable === false || profile.safetyCritical;
  a.classification = {
    changeClass: classI ? 'I' : 'II',
    category: profile.changeType,
    requalification: classI ? (profile.regulated ? ['FAI', 'PPAP'] : ['FAI']) : [],
    rationale: classI
      ? [fff.fit && 'Fit changes.', fff.function && 'Function changes.', fff.form && 'Form changes.', profile.interchangeable === false && 'Not interchangeable.', profile.safetyCritical && 'Safety-critical part.'].filter(Boolean)
      : ['No form, fit or function change and the part is interchangeable.'],
  };
  a.departments = DEPARTMENTS.map((d) => ({ ...d, required: d.id === 'safety' ? profile.safetyCritical : d.id === 'procurement' ? a.impacts.tickets.length > 0 || profile.changeType === 'supplier' : d.required }));
  const maxLead = Math.max(...a.departments.filter((d) => d.required).map((d) => d.leadDays));
  const sop = Math.min(5, nDocs);
  const requal = a.classification.requalification.includes('PPAP') ? 10 : a.classification.requalification.includes('FAI') ? 7 : 0;
  a.delay = {
    days: maxLead + sop + requal,
    criticalPath: [{ step: 'Department approvals (longest lead)', days: maxLead }, { step: `SOP / WI revisions (${sop} documents)`, days: sop }, ...(requal ? [{ step: requal === 10 ? 'Supplier PPAP' : 'First Article Inspection', days: requal }] : [])],
    parallel: a.departments.filter((d) => d.required && d.leadDays < maxLead).map((d) => ({ step: `${d.label} review`, days: d.leadDays })),
  };
  a.narrative = `Simulated change ${cur}${prop ? ` → ${prop}` : ''} scores ${score}/100 (${a.risk.band}). It is a Class ${a.classification.changeClass} change touching ${nDocs} controlled documents and ${a.impacts.tickets.length} open ticket(s). Estimated time to production is ${a.delay.days} days.`;
  a.graph = buildGraph(a);
  return ok(a);
}

// ───────────────────────── dashboard ─────────────────────────
function dashboard() {
  if (SCENARIO === 'empty' || !state.sample.seeded) return { ecos: [], holds: [], stats: { activeEcos: 0, blocked: 0, avgRisk: 0, partsOnHold: 0 } };
  const g = gate();
  const ecos = [
    { key: 'ENG-42', url: ECO_URL, summary: ECO_TITLE, status: 'In Review', riskScore: state.analysis ? state.analysis.risk.score : null, riskBand: state.analysis ? state.analysis.risk.band : null, pendingApprovals: g.pending.length || (state.approvals.length ? 0 : 5), gate: state.analysis ? g.state : 'unknown', updatedAt: '2026-12-05T08:30:00Z', parts: ['BC-X200', 'BC-Y350', 'HSG-220'] },
    { key: 'ENG-50', url: `${SITE}/browse/ENG-50`, summary: 'Change BC-X200 contact plating from tin to silver', status: 'In Review', riskScore: 54, riskBand: 'high', pendingApprovals: 3, gate: 'blocked', updatedAt: '2026-12-04T15:10:00Z', parts: ['BC-X200'] },
    { key: 'ENG-47', url: `${SITE}/browse/ENG-47`, summary: 'Second source for BMS thermistor NTC-10K (Murata → TDK)', status: 'Approval', riskScore: 41, riskBand: 'medium', pendingApprovals: 1, gate: 'blocked', updatedAt: '2026-12-03T11:45:00Z', parts: ['NTC-10K'] },
    { key: 'ENG-37', url: `${SITE}/browse/ENG-37`, summary: 'Update label LBL-ES300 with new UKCA mark', status: 'Ready for Production', riskScore: 12, riskBand: 'low', pendingApprovals: 0, gate: 'ready', updatedAt: '2026-11-28T09:00:00Z', parts: ['LBL-ES300'] },
    { key: 'ENG-33', url: `${SITE}/browse/ENG-33`, summary: 'Torque spec change on motor mount bolts MB-M8-30', status: 'In Progress', riskScore: null, riskBand: null, pendingApprovals: 0, gate: 'unknown', updatedAt: '2026-11-21T14:20:00Z', parts: ['MB-M8-30'] },
  ];
  const holds = [
    { part: 'BC-X200', ecoKey: 'ENG-42', ecoSummary: ECO_TITLE, ecoUrl: ECO_URL, status: 'In Review', riskScore: 78, riskBand: 'critical', proposedPart: 'BC-Y350', pendingApprovals: g.pending.map((p) => p.departmentLabel), updatedAt: '2026-12-05T08:30:00Z', active: true },
    { part: 'BC-X200', ecoKey: 'ENG-50', ecoSummary: 'Change BC-X200 contact plating from tin to silver', ecoUrl: `${SITE}/browse/ENG-50`, status: 'In Review', riskScore: 54, riskBand: 'high', proposedPart: 'BC-X200-AG', pendingApprovals: ['Quality', 'Procurement', 'Manufacturing Engineering'], updatedAt: '2026-12-04T15:10:00Z', active: true },
    { part: 'HSG-220', ecoKey: 'ENG-42', ecoSummary: ECO_TITLE, ecoUrl: ECO_URL, status: 'In Review', riskScore: 78, riskBand: 'critical', proposedPart: 'HSG-350', pendingApprovals: g.pending.map((p) => p.departmentLabel), updatedAt: '2026-12-05T08:30:00Z', active: true },
    { part: 'NTC-10K', ecoKey: 'ENG-47', ecoSummary: 'Second source for BMS thermistor NTC-10K (Murata → TDK)', ecoUrl: `${SITE}/browse/ENG-47`, status: 'Approval', riskScore: 41, riskBand: 'medium', proposedPart: 'NTC-10K-T', pendingApprovals: ['Quality'], updatedAt: '2026-12-03T11:45:00Z', active: true },
  ];
  const scored = ecos.filter((e) => e.riskScore != null);
  return {
    ecos,
    holds,
    stats: { activeEcos: ecos.filter((e) => e.gate !== 'ready').length, blocked: ecos.filter((e) => e.gate === 'blocked').length, avgRisk: Math.round(scored.reduce((s, e) => s + e.riskScore, 0) / scored.length), partsOnHold: new Set(holds.map((h) => h.part)).size },
  };
}

const PROJECTS = [
  { id: '10000', key: 'ENG', name: 'Engineering Changes', issueTypes: [{ id: '10001', name: 'ECO', subtask: false }, { id: '10002', name: 'Task', subtask: false }, { id: '10003', name: 'Bug', subtask: false }, { id: '10004', name: 'Sub-task', subtask: true }] },
  { id: '10010', key: 'SUP', name: 'Supplier Quality', issueTypes: [{ id: '10011', name: 'Task', subtask: false }, { id: '10012', name: 'Sub-task', subtask: true }] },
  { id: '10020', key: 'MFG', name: 'Manufacturing Ops', issueTypes: [{ id: '10021', name: 'Story', subtask: false }, { id: '10022', name: 'Task', subtask: false }, { id: '10023', name: 'Subtask', subtask: true }] },
];
const SPACES = [
  { id: '65537', key: 'MFG', name: 'Manufacturing Ops' },
  { id: '65538', key: 'ENG', name: 'Electrical Engineering' },
  { id: '65539', key: 'QA', name: 'Quality Assurance' },
];
const DESKS = [{ id: '1', projectKey: 'SUP', projectName: 'Supplier Requests' }];

const SAMPLE_MANIFEST = () => ({
  projectKey: 'ENG',
  spaceKey: 'MFG',
  serviceDeskId: '1',
  ecoKey: ECO_KEY,
  ecoUrl: ECO_URL,
  createdAt: '2026-12-01T10:00:00Z',
  pages: IMPACTS.documents.map((d) => ({ id: d.id, title: d.title, url: d.url })),
  issues: ['ENG-42', 'ENG-50', 'ENG-38', 'SUP-17', 'SUP-21'],
});
if (state.sample.seeded) state.sample.manifest = SAMPLE_MANIFEST();

// ───────────────────────── router ─────────────────────────
export function mockContext() {
  return { moduleKey: 'rippleguard', extension: { issue: { key: ECO_KEY, id: '10042', type: 'ECO' }, project: { key: 'ENG' } }, siteUrl: SITE };
}

export async function mockInvoke(name, payload = {}) {
  if (SCENARIO === 'error' && name !== 'page.diagnostics') {
    await wait(500);
    return fail('UPSTREAM_ERROR', 'Jira returned 503 Service Unavailable while loading the issue. Try again in a moment.');
  }
  switch (name) {
    case 'panel.getState': {
      await wait(450);
      return ok({
        issueKey: ECO_KEY,
        issueSummary: state.isEco ? ECO_TITLE : 'Update torque spec on BC-X200 mounting screws',
        isEco: state.isEco,
        profile: state.profile,
        analysis: state.analysis,
        gate: gate(),
        approvals: state.approvals,
        ledgerSummary: ledgerSummary(),
        config: { frameworks: CONFIG.frameworks, departments: CONFIG.departments },
        capabilities: { confluence: true, jsm: true, llm: true, teamworkGraph: true },
      });
    }
    case 'panel.saveProfile': {
      await wait(500);
      const p = payload.profile || {};
      state.profile = { ...clone(BASE_PROFILE), ...p, ecoKey: ECO_KEY, source: 'profile' };
      state.isEco = true;
      appendEvent(state.ledger, ECO_KEY, 'PROFILE_UPDATED', `ECO profile saved: ${state.profile.currentPart || '?'} → ${state.profile.proposedPart || '?'}`, {});
      return ok({ profile: state.profile });
    }
    case 'panel.runAnalysis': {
      await wait(1600);
      state.isEco = true;
      state.profile = state.profile || clone(BASE_PROFILE);
      state.analysis = makeAnalysis(state.profile);
      refreshCompliance();
      appendEvent(state.ledger, ECO_KEY, 'ECO_ANALYZED', `Impact analysis: risk ${state.analysis.risk.score} (${state.analysis.risk.band}), Class ${state.analysis.classification.changeClass}`, { risk: state.analysis.risk.score });
      return ok({ analysis: state.analysis, gate: gate() });
    }
    case 'panel.createApprovals': {
      await wait(1100);
      if (!state.analysis) return fail('NO_ANALYSIS', 'Run the impact analysis before creating approvals.');
      const existing = state.approvals;
      let created = [];
      if (!existing.length) {
        state.approvals = buildApprovals();
        created = state.approvals;
        appendEvent(state.ledger, ECO_KEY, 'APPROVALS_CREATED', `${created.length} approval sub-tasks created`, { keys: created.map((a) => a.key) });
      }
      refreshCompliance();
      return ok({ created, existing: created.length ? [] : existing, gate: gate() });
    }
    case 'panel.postRedlines': {
      await wait(1300);
      if (!state.analysis) return fail('NO_ANALYSIS', 'Run the impact analysis first.');
      const docs = state.analysis.impacts.documents.filter((d) => !payload.pageIds || payload.pageIds.includes(d.id));
      const posted = docs.filter((d) => d.docKind !== 'spec').map((d, i) => ({ pageId: d.id, title: d.title, url: d.url, commentId: `c${900 + i}`, changes: d.matches.length }));
      const skipped = docs.filter((d) => d.docKind === 'spec').map((d) => ({ pageId: d.id, title: d.title, reason: 'Page is restricted: you do not have permission to comment.' }));
      state.redlinesPosted = posted.length > 0;
      refreshCompliance();
      appendEvent(state.ledger, ECO_KEY, 'REDLINES_POSTED', `Redlines posted on ${posted.length} pages`, { pages: posted.map((p) => p.pageId) });
      return ok({ posted, skipped });
    }
    case 'panel.publishReport': {
      await wait(1400);
      if (!state.analysis) return fail('NO_ANALYSIS', 'Run the impact analysis first.');
      state.reportPublished = true;
      refreshCompliance();
      appendEvent(state.ledger, ECO_KEY, 'REPORT_PUBLISHED', 'Audit report published to Confluence (MFG)', { pageId: '99001' });
      return ok({ pageId: '99001', url: `${WIKI}/99001`, title: `ECO Audit Report — ${ECO_KEY} ${ECO_TITLE}` });
    }
    case 'panel.getLedger':
    case 'page.getLedger': {
      await wait(350);
      if (name === 'page.getLedger' && payload.ecoKey && payload.ecoKey !== ECO_KEY) {
        const list = [];
        appendEvent(list, payload.ecoKey, 'ECO_ANALYZED', 'Impact analysis completed', {}, '2026-12-03T10:00:00Z');
        appendEvent(list, payload.ecoKey, 'APPROVALS_CREATED', 'Approval sub-tasks created', {}, '2026-12-03T10:05:00Z');
        return ok({ events: list, verification: verifyLedger(list) });
      }
      return ok({ events: state.ledger, verification: verifyLedger(state.ledger) });
    }
    case 'page.getDashboard':
      await wait(500);
      return ok(dashboard());
    case 'page.simulate':
      await wait(1400);
      return simulate(payload);
    case 'page.convertToEco':
      await wait(1200);
      if (!payload.projectKey) return fail('VALIDATION', 'Choose a project.');
      return ok({ issueKey: `${payload.projectKey}-61`, url: `${SITE}/browse/${payload.projectKey}-61` });
    case 'page.getProjects':
      await wait(300);
      return ok(PROJECTS);
    case 'page.getSpaces':
      await wait(300);
      return ok(SPACES);
    case 'page.getServiceDesks':
      await wait(300);
      return ok(DESKS);
    case 'page.getBom':
      return { ok: true, data: { rows: 0, chunks: 0, updatedAt: null } };
    case 'page.getConfig':
      await wait(400);
      return ok({ config: CONFIG, isAdmin: IS_ADMIN });
    case 'page.saveConfig':
      await wait(600);
      if (!IS_ADMIN) return fail('FORBIDDEN', 'Only Jira administrators can change RippleGuard settings.');
      CONFIG = clone(payload.config);
      return ok({ config: CONFIG });
    case 'page.searchUsers': {
      await wait(250);
      const q = (payload.query || '').toLowerCase();
      return ok(USERS.filter((u) => u.displayName.toLowerCase().includes(q)).slice(0, 8));
    }
    case 'page.seedSample':
      await wait(2600);
      state.sample = { seeded: true, manifest: SAMPLE_MANIFEST() };
      return ok({ created: { pages: 5, tickets: 3, ecos: 2 }, ecoKey: ECO_KEY, ecoUrl: ECO_URL });
    case 'page.resetSample':
      await wait(1500);
      state.sample = { seeded: false, manifest: null };
      return ok({ deleted: { pages: 5, issues: 5 } });
    case 'page.getSampleStatus':
      await wait(300);
      return ok(state.sample);
    case 'page.diagnostics':
      await wait(900);
      return ok({
        jira: { status: 'ok', detail: 'REST v3 reachable as user; 3 projects visible' },
        confluence: { status: 'ok', detail: '3 spaces visible; CQL search OK' },
        jsm: { status: 'ok', detail: '1 service desk (SUP)' },
        teamworkGraph: { status: 'warn', detail: 'Curated query returned 0 results for remote links (others OK)' },
        llm: { status: 'ok', detail: 'Forge LLM claude-haiku-5-5 responded in 1.2 s' },
        storage: { status: 'ok', detail: 'KVS read/write OK (14 keys)' },
      });
    default:
      return fail('UNKNOWN_RESOLVER', `Mock has no resolver named ${name}`);
  }
}
