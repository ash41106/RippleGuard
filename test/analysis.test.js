import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeConfig,
  classifyChange,
  determineDepartments,
  scoreRisk,
  riskBand,
  estimateDelay,
  recommendDisposition,
  mapCompliance,
  COMPLIANCE_DISCLAIMER,
  normalizeImpacts,
  ticketQty,
} from '../src/domain/index.js';
import { IMPACTS, CONFIG_PARTIAL } from './fixtures/sample.js';

const base = {
  ecoKey: 'ENG-1',
  title: 't',
  currentPart: 'AB-100',
  proposedPart: 'AB-200',
  additionalParts: [],
  description: '',
  productLine: null,
  changeType: 'design',
  fff: { form: false, fit: false, function: false },
  interchangeable: true,
  safetyCritical: false,
  regulated: false,
  regulatoryFrameworks: ['ISO9001'],
  effectivity: { type: 'use-up', value: null },
  inventory: [],
  reason: '',
  source: 'profile',
};
const prof = (over) => ({ ...base, ...over });
const EMPTY = { documents: [], tickets: [], conflicts: [], people: [] };

// ---------------------------------------------------------------- classification

test('classifyChange: Class II for documentation-only change', () => {
  const c = classifyChange(prof({ changeType: 'documentation', proposedPart: null }), EMPTY);
  assert.equal(c.changeClass, 'II');
  assert.equal(c.category, 'documentation');
  assert.deepEqual(c.requalification, []);
  assert.ok(c.rationale.some((r) => /Documentation-only.*Class II/.test(r)));
});

test('classifyChange: each Class I trigger cites its reason', () => {
  const fit = classifyChange(prof({ fff: { form: false, fit: true, function: false } }), EMPTY);
  assert.equal(fit.changeClass, 'I');
  assert.ok(fit.rationale.some((r) => /Fit affected.*→ Class I per EIA-649 practice/.test(r)));
  assert.deepEqual(fit.requalification, ['FAI']);

  assert.equal(classifyChange(prof({ interchangeable: false }), EMPTY).changeClass, 'I');
  assert.equal(classifyChange(prof({ safetyCritical: true }), EMPTY).changeClass, 'I');
  const reg = classifyChange(prof({ regulated: true, regulatoryFrameworks: ['ISO13485'], fff: { form: false, fit: false, function: true } }), EMPTY);
  assert.equal(reg.changeClass, 'I');
  assert.deepEqual(reg.requalification, ['FAI', 'Validation']);
  assert.ok(reg.rationale.some((r) => /Regulated product \(ISO 13485\)/.test(r)));
});

test('classifyChange: PPAP for IATF, FAI for supplier/process changes', () => {
  const sup = classifyChange(prof({ changeType: 'supplier', regulatoryFrameworks: ['IATF16949'] }), EMPTY);
  assert.equal(sup.changeClass, 'II');
  assert.deepEqual(sup.requalification, ['FAI', 'PPAP']);
  const docIatf = classifyChange(prof({ changeType: 'documentation', regulatoryFrameworks: ['IATF16949'] }), EMPTY);
  assert.deepEqual(docIatf.requalification, []);
});

test('classifyChange tolerates missing input', () => {
  const c = classifyChange(undefined, undefined);
  assert.equal(c.changeClass, 'II');
  assert.ok(Array.isArray(c.rationale));
});

// ---------------------------------------------------------------- departments

test('determineDepartments: requirements, reasons and approver selection', () => {
  const cfg = mergeConfig(CONFIG_PARTIAL);
  const p = prof({ currentPart: 'BC-X200', proposedPart: 'BC-Y350', interchangeable: false, fff: { form: true, fit: true, function: true }, safetyCritical: true });
  const c = classifyChange(p, IMPACTS);
  const depts = determineDepartments(p, c, IMPACTS, cfg);
  const byId = Object.fromEntries(depts.map((d) => [d.id, d]));
  for (const id of ['quality', 'engineering', 'procurement', 'safety', 'manufacturing', 'documentControl']) assert.equal(byId[id].required, true, id);
  assert.equal(byId.regulatory.required, false);
  // required first
  assert.ok(depts.findIndex((d) => !d.required) > depts.findLastIndex((d) => d.required));
  // configured quality approver with the lowest open workload (acc-qa-2: 2 < acc-qa-1: 7)
  assert.deepEqual(byId.quality.approver, { accountId: 'acc-qa-2', displayName: 'Aiko Tanaka', source: 'config' });
  assert.equal(byId.safety.approver.accountId, 'acc-hse-1');
  // procurement falls back to the supplier ticket assignee
  assert.deepEqual(byId.procurement.approver, { accountId: 'acc-buy-1', displayName: 'Marcus Oyelaran', source: 'ticket-assignee' });
  // document control falls back to the most frequent doc owner
  assert.equal(byId.documentControl.approver.accountId, 'acc-mfg-1');
  assert.equal(byId.documentControl.approver.source, 'document-owner');
  assert.match(byId.procurement.reason, /PO-44817/);
  assert.match(byId.safety.reason, /high voltage/);
  assert.equal(byId.regulatory.leadDays, 10);
  assert.equal(byId.engineering.approver, null);
});

test('determineDepartments: documentation-only change needs Quality (+ Document Control when docs affected)', () => {
  const p = prof({ changeType: 'documentation', proposedPart: null });
  const c = classifyChange(p, EMPTY);
  const req = determineDepartments(p, c, EMPTY).filter((d) => d.required).map((d) => d.id);
  assert.deepEqual(req, ['quality']);
  const withDoc = { ...EMPTY, documents: [{ id: '9', title: 'Spec', docKind: 'spec' }] };
  assert.deepEqual(determineDepartments(p, c, withDoc).filter((d) => d.required).map((d) => d.id), ['quality', 'documentControl']);
});

test('determineDepartments: regulatory for regulated Class I; role-based approver; junk input', () => {
  const p = prof({ regulated: true, regulatoryFrameworks: ['ISO13485'], fff: { form: false, fit: false, function: true } });
  const c = classifyChange(p, EMPTY);
  const im = { ...EMPTY, people: [{ accountId: 'r1', displayName: 'Rae', roles: ['regulatory'], openWorkload: 1 }] };
  const reg = determineDepartments(p, c, im).find((d) => d.id === 'regulatory');
  assert.equal(reg.required, true);
  assert.deepEqual(reg.approver, { accountId: 'r1', displayName: 'Rae', source: 'people-role' });
  const junk = determineDepartments(null, null, null, null);
  assert.equal(junk.find((d) => d.id === 'quality').required, true);
});

// ---------------------------------------------------------------- risk

test('riskBand thresholds', () => {
  assert.equal(riskBand(0), 'low');
  assert.equal(riskBand(24), 'low');
  assert.equal(riskBand(25), 'medium');
  assert.equal(riskBand(49), 'medium');
  assert.equal(riskBand(50), 'high');
  assert.equal(riskBand(74), 'high');
  assert.equal(riskBand(75), 'critical');
  assert.equal(riskBand(undefined), 'low');
});

test('scoreRisk: low for a Class II documentation change', () => {
  const p = prof({ changeType: 'documentation' });
  const r = scoreRisk(p, classifyChange(p, EMPTY), EMPTY);
  assert.equal(r.score, 0);
  assert.equal(r.band, 'low');
  assert.deepEqual(r.factors, []);
});

test('scoreRisk: explainable factors, clamped at 100', () => {
  const p = prof({
    interchangeable: false, safetyCritical: true, fff: { form: true, fit: true, function: true },
    regulated: true, regulatoryFrameworks: ['ISO13485', 'QMSR'],
    effectivity: { type: 'immediate', value: null }, inventory: [{ location: 'field', qty: 4300 }],
  });
  const r = scoreRisk(p, classifyChange(p, IMPACTS), IMPACTS);
  assert.equal(r.score, 100);
  assert.equal(r.band, 'critical');
  const ids = r.factors.map((f) => f.id);
  for (const id of ['class-i', 'fff-form', 'fff-fit', 'fff-function', 'non-interchangeable', 'safety-critical', 'safety-signals', 'sop-wi', 'bom', 'supplier-orders', 'conflicts', 'regulated', 'immediate-field', 'ripple-depth-2']) {
    assert.ok(ids.includes(id), id);
  }
  assert.ok(!ids.includes('open-tickets')); // the JSM ticket is done
  const sup = r.factors.find((f) => f.id === 'supplier-orders');
  assert.match(sup.detail, /PO-44817 \(qty 5,000\)/);
  for (const f of r.factors) {
    assert.ok(f.points > 0 && typeof f.label === 'string' && typeof f.detail === 'string');
  }
  // sorted by points desc
  for (let i = 1; i < r.factors.length; i++) assert.ok(r.factors[i - 1].points >= r.factors[i].points);
  assert.ok(r.factors.reduce((s, f) => s + f.points, 0) > 100);
});

test('scoreRisk: SOP weight diminishes and conflicts weigh heavily', () => {
  const docs = (n) => ({ ...EMPTY, documents: Array.from({ length: n }, (_, i) => ({ id: String(i), title: `SOP-${i}`, docKind: 'sop' })) });
  const pts = (n) => scoreRisk(base, { changeClass: 'II' }, docs(n)).factors.find((f) => f.id === 'sop-wi').points;
  assert.ok(pts(1) < pts(2) && pts(2) < pts(4));
  assert.ok(pts(2) - pts(1) <= pts(1)); // second document adds less than the first
  assert.ok(pts(6) - pts(5) <= pts(2) - pts(1));
  assert.ok(pts(50) <= 12);
  const conflict = scoreRisk(base, { changeClass: 'II' }, { ...EMPTY, conflicts: [{ key: 'X-1', sharedParts: ['AB-100'] }] });
  assert.equal(conflict.factors[0].id, 'conflicts');
  assert.equal(conflict.factors[0].points, 15);
  assert.equal(scoreRisk(null, null, null).score, 0);
});

test('ticketQty parses explicit fields and summaries', () => {
  assert.equal(ticketQty({ qty: 12 }), 12);
  assert.equal(ticketQty({ summary: 'order qty: 2,500' }), 2500);
  assert.equal(ticketQty({ summary: '300 pcs of AB-1' }), 300);
  assert.equal(ticketQty({ summary: 'nothing' }), null);
  assert.equal(ticketQty(null), null);
});

test('normalizeImpacts fills missing lists and fields', () => {
  const n = normalizeImpacts({ documents: [null, { id: 1 }], tickets: [{ key: 'A-1', statusCategory: 'weird' }] });
  assert.equal(n.documents.length, 1);
  assert.equal(n.documents[0].docKind, 'other');
  assert.equal(n.documents[0].depth, 1);
  assert.equal(n.tickets[0].statusCategory, 'new');
  assert.deepEqual(n.conflicts, []);
});

// ---------------------------------------------------------------- delay

test('estimateDelay: parallel approvals + SOP revision + requalification', () => {
  const p = prof({ interchangeable: false, fff: { form: false, fit: true, function: false }, safetyCritical: true });
  const c = classifyChange(p, IMPACTS);
  const depts = determineDepartments(p, c, IMPACTS, mergeConfig({}));
  const d = estimateDelay(c, depts, IMPACTS);
  // procurement 5d longest; conflict 2d; 2 SOP/WI -> 2d; FAI 7d
  assert.deepEqual(d.criticalPath.map((s) => s.days), [5, 2, 2, 7]);
  assert.equal(d.days, 16);
  assert.equal(d.parallel[0].days, 5);
  assert.ok(d.parallel.every((s) => /approval$/.test(s.step)));
});

test('estimateDelay: PPAP and validation; empty input', () => {
  const d = estimateDelay({ requalification: ['FAI', 'PPAP', 'Validation'] }, [{ id: 'regulatory', label: 'Regulatory Affairs', required: true, leadDays: 10 }], EMPTY);
  assert.deepEqual(d.criticalPath.map((s) => s.days), [10, 10, 10]);
  assert.equal(d.days, 30);
  const docs = { ...EMPTY, documents: Array.from({ length: 9 }, (_, i) => ({ id: String(i), docKind: 'work-instruction' })) };
  assert.equal(estimateDelay({}, [], docs).days, 5); // capped at 5
  assert.deepEqual(estimateDelay(undefined, undefined, undefined), { days: 0, criticalPath: [], parallel: [] });
});

// ---------------------------------------------------------------- disposition

test('recommendDisposition: interchangeable, low risk -> use-up / use-as-is', () => {
  const p = prof({ inventory: [{ location: 'stores', qty: 100 }, { location: 'supplier', qty: 50 }] });
  const d = recommendDisposition(p, { changeClass: 'II' }, { band: 'low' });
  assert.deepEqual(d.items.map((i) => [i.location, i.qty, i.recommendation]), [['stores', 100, 'use-up'], ['supplier', 50, 'use-up']]);
  assert.equal(d.effectivity.type, 'use-up');
  assert.match(d.effectivity.advice, /Use-up effectivity/);
});

test('recommendDisposition: non-interchangeable -> scrap/RTV/rework', () => {
  const p = prof({ interchangeable: false, effectivity: { type: 'use-up', value: null } });
  const d = recommendDisposition(p, { changeClass: 'I' }, { band: 'high' });
  const rec = Object.fromEntries(d.items.map((i) => [i.location, i.recommendation]));
  assert.deepEqual(rec, { stores: 'scrap', wip: 'rework', 'finished-goods': 'use-as-is', supplier: 'return-to-vendor', field: 'use-as-is' });
  assert.ok(d.items.every((i) => i.qty === 0 && /No quantity recorded/.test(i.rationale)));
  assert.match(d.effectivity.advice, /not appropriate/);
});

test('recommendDisposition: safety-critical -> scrap + field retrofit advice', () => {
  const p = prof({ interchangeable: false, safetyCritical: true, effectivity: { type: 'immediate', value: null }, inventory: [{ location: 'stores', qty: 10 }, { location: 'field', qty: 4300 }] });
  const d = recommendDisposition(p, { changeClass: 'I' }, { band: 'critical' });
  assert.equal(d.items[0].recommendation, 'scrap');
  assert.equal(d.items[1].location, 'field');
  assert.equal(d.items[1].recommendation, 'rework');
  assert.match(d.items[1].rationale, /retrofit/i);
  assert.match(d.effectivity.advice, /4,300 field units/);
  assert.equal(recommendDisposition(null, null, null).items.length, 5);
});

// ---------------------------------------------------------------- compliance

test('mapCompliance: ISO 9001 default with evidence status', () => {
  const none = mapCompliance(prof({ regulatoryFrameworks: [] }), { requalification: [] }, {});
  assert.deepEqual(none.map((r) => r.clause), ['6.3', '8.3.6', '8.5.6', '7.5.3']);
  assert.ok(none.every((r) => r.status === 'pending' && r.framework === 'ISO9001' && r.obligation.length > 20));
  const all = mapCompliance(base, { requalification: [] }, { analyzed: true, approvalsCreated: true, approvalsComplete: true, redlinesPosted: true, reportPublished: true });
  // A draft redline is not an updated document, so 7.5.3 stays pending.
  assert.deepEqual(all.filter((r) => r.status !== 'met').map((r) => r.clause), ['7.5.3']);
  const partial = mapCompliance(base, {}, { analyzed: true });
  assert.equal(partial.find((r) => r.clause === '6.3').status, 'met');
  assert.equal(partial.find((r) => r.clause === '8.5.6').status, 'pending');
  // process change: 8.3.6 (design changes) not applicable
  assert.ok(!mapCompliance(prof({ changeType: 'process' }), {}, {}).some((r) => r.clause === '8.3.6'));
});

test('mapCompliance: medical, aerospace, automotive frameworks', () => {
  const p = prof({ regulatoryFrameworks: ['ISO13485', 'QMSR', 'AS9100', 'IATF16949'], changeType: 'supplier' });
  const c = { requalification: ['FAI', 'PPAP'] };
  const rows = mapCompliance(p, c, { faiComplete: true, frameworks: ['ISO9001'] });
  const keys = rows.map((r) => `${r.framework}:${r.clause}`);
  for (const k of ['ISO9001:6.3', 'ISO13485:4.2.4', 'ISO13485:4.2.5', 'ISO13485:7.4.1', 'ISO13485:8.3', 'QMSR:820.10', 'QMSR:820.35', 'AS9100:8.5.6', 'AS9100:AS9102', 'IATF16949:8.5.6.1', 'IATF16949:8.3.4.4']) {
    assert.ok(keys.includes(k), k);
  }
  assert.ok(!keys.includes('ISO13485:7.3.9')); // supplier change: design-change clause n/a
  assert.equal(rows.find((r) => r.clause === 'AS9102').status, 'met');
  assert.equal(rows.find((r) => r.clause === '8.3.4.4').status, 'pending');
  assert.match(rows.find((r) => r.clause === '820.10').obligation, /2 February 2026/);
  assert.match(COMPLIANCE_DISCLAIMER, /not legal or regulatory advice/);
  assert.ok(mapCompliance(undefined, undefined, undefined).length > 0);
});

test('redlines leave revision history alone and say what they do not change', async () => {
  const { buildRedline } = await import('../src/domain/index.js');
  const r = buildRedline({
    storageBody: '<h2>Steps</h2><p>Seat BC-X200, cut-out 12.0 x 8.0 mm</p><h2>Revision history</h2><p>2025-09-18 Added pull test for BC-X200</p><h2>Tools</h2><p>BC-X200 crimper</p>',
    currentPart: 'BC-X200', proposedPart: 'BC-Y350', specs: ['60A', '13.2mm'],
  });
  assert.equal(r.count, 2);
  assert.doesNotMatch(r.html, /2025-09-18/);
  assert.match(r.html, /Only the part number is changed/);
  assert.match(r.html, /60A, 13\.2mm/);
});

test('swapping a material or chemistry is a function change; the same material twice is not', async () => {
  const { detectFffHints } = await import('../src/domain/extract.js');
  for (const t of ['Change o-ring OR-2215 from EPDM to NBR', 'Change 316L to 304 stainless on VLV-300', 'Cell PCK-100 LFP -> NMC']) assert.equal(detectFffHints(t).function, true, t);
  assert.equal(detectFffHints('Change label on PCK-100 from tin box to tin tray').function, false);
});
