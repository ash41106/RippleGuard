import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeConfig,
  inferProfile,
  classifyChange,
  determineDepartments,
  scoreRisk,
  estimateDelay,
  recommendDisposition,
  mapCompliance,
  buildGraph,
  templateNarrative,
  buildNarrativeMessages,
  buildAuditReport,
  buildRedline,
  createLedgerEvent,
  verifyLedger,
  COMPLIANCE_DISCLAIMER,
} from '../src/domain/index.js';
import { ECO_ISSUE, IMPACTS, CONFIG_PARTIAL, SITE_URL, SOP_ASM_014 } from './fixtures/sample.js';

/** Minimal XML well-formedness check (tag balance, entities) for storage-format output. */
function assertWellFormed(xml) {
  const body = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|#39;|#\d+;)/.test(body), 'unescaped ampersand');
  const stack = [];
  const re = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g;
  let m;
  let last = 0;
  while ((m = re.exec(body)) !== null) {
    const between = body.slice(last, m.index);
    assert.ok(!/[<>]/.test(between), `stray angle bracket near: ${between.slice(0, 80)}`);
    last = m.index + m[0].length;
    const [, close, name, , self] = m;
    if (self) continue;
    if (close) {
      const top = stack.pop();
      assert.equal(top, name, `mismatched </${name}>`);
    } else stack.push(name);
  }
  assert.ok(!/[<>]/.test(body.slice(last)), 'stray angle bracket at end');
  assert.deepEqual(stack, [], 'unclosed tags');
}

function runAnalysis() {
  const config = mergeConfig(CONFIG_PARTIAL);
  const profile = inferProfile(ECO_ISSUE, config);
  const classification = classifyChange(profile, IMPACTS);
  const departments = determineDepartments(profile, classification, IMPACTS, config);
  const risk = scoreRisk(profile, classification, IMPACTS);
  const delay = estimateDelay(classification, departments, IMPACTS);
  const disposition = recommendDisposition(profile, classification, risk);
  const compliance = mapCompliance(profile, classification, { analyzed: true, approvalsCreated: true, frameworks: config.frameworks });
  const analysis = {
    id: 'an-1',
    ecoKey: 'ENG-42',
    ecoUrl: `${SITE_URL}/browse/ENG-42`,
    createdAt: '2026-12-05T10:00:00.000Z',
    initiatorAccountId: 'acc-eng-1',
    mode: 'analysis',
    profile,
    parts: { current: profile.currentPart, proposed: profile.proposedPart, all: [profile.currentPart, profile.proposedPart, ...profile.additionalParts] },
    classification,
    impacts: IMPACTS,
    departments,
    risk,
    delay,
    disposition,
    compliance,
    warnings: ['JSM not installed: service desk requests skipped'],
  };
  analysis.graph = buildGraph(analysis);
  analysis.narrative = templateNarrative(analysis);
  analysis.narrativeSource = 'template';
  return analysis;
}

test('end-to-end: ES-300 BC-X200 -> BC-Y350 produces a sensible, deterministic analysis', () => {
  const a = runAnalysis();
  assert.equal(a.profile.currentPart, 'BC-X200');
  assert.equal(a.profile.proposedPart, 'BC-Y350');
  assert.equal(a.classification.changeClass, 'I');
  assert.ok(a.classification.requalification.includes('FAI'));
  assert.ok(['high', 'critical'].includes(a.risk.band), a.risk.band);
  assert.ok(a.risk.score >= 75);
  const req = a.departments.filter((d) => d.required).map((d) => d.id);
  for (const id of ['quality', 'safety', 'procurement', 'engineering', 'manufacturing', 'documentControl']) assert.ok(req.includes(id), id);
  assert.ok(!req.includes('regulatory'));
  assert.ok(a.delay.days > 0);
  assert.equal(a.delay.criticalPath.reduce((s, x) => s + x.days, 0), a.delay.days);
  // safety-critical + non-interchangeable: stores scrapped, supplier stock returned, field retrofit
  const rec = Object.fromEntries(a.disposition.items.map((i) => [i.location, i]));
  assert.equal(rec.stores.recommendation, 'scrap');
  assert.equal(rec.stores.qty, 1200);
  assert.equal(rec.supplier.recommendation, 'return-to-vendor');
  assert.equal(rec.field.recommendation, 'rework');
  assert.equal(a.disposition.effectivity.type, 'serial');
  assert.ok(a.compliance.every((r) => r.framework === 'ISO9001'));
  assert.ok(a.graph.nodes.some((n) => n.id === 'conflict:ENG-50'));
  assert.ok(a.graph.nodes.some((n) => n.id === 'approver:safety' && n.label === 'Grace Mbeki'));
  assert.match(a.narrative, /Class I \(major\)/);
  assert.match(a.narrative, /ENG-50/);
  // deterministic
  assert.deepEqual(runAnalysis(), a);
  assert.equal(buildNarrativeMessages(a).length, 2);
});

test('end-to-end: audit report is well-formed storage XHTML with every section', () => {
  const analysis = runAnalysis();
  const e1 = createLedgerEvent(null, { ecoKey: 'ENG-42', type: 'ECO_ANALYZED', actorAccountId: 'acc-eng-1', summary: 'Impact analysis: risk <critical> & Class I', data: { risk: analysis.risk.score } }, '2026-12-05T10:00:00.000Z');
  const e2 = createLedgerEvent(e1, { ecoKey: 'ENG-42', type: 'APPROVALS_CREATED', actorAccountId: null, summary: '6 approval sub-tasks', data: {} }, '2026-12-05T10:01:00.000Z');
  const ledger = [e1, e2];
  const approvals = [
    { key: 'ENG-43', url: '/browse/ENG-43', department: 'quality', departmentLabel: 'Quality', assignee: { accountId: 'acc-qa-2', displayName: 'Aiko Tanaka' }, status: 'Done', done: true },
    { key: 'ENG-44', url: '/browse/ENG-44', department: 'safety', departmentLabel: 'Safety', assignee: null, status: 'To Do', done: false },
  ];
  const { title, storageBody } = buildAuditReport({ analysis, ledger, verification: verifyLedger(ledger), approvals, siteUrl: SITE_URL });
  assert.match(title, /^RippleGuard ECO audit: ENG-42 – .*\(2026-12-05\)$/);
  for (const h of ['Executive summary', 'Change definition', 'Classification and requalification', 'Blast radius', 'Risk', 'Approvals and sign-offs', 'Disposition and effectivity', 'Compliance clause matrix', 'Tamper-evident ledger', 'Disclaimer']) {
    assert.ok(storageBody.includes(`<h2>${h}</h2>`), h);
  }
  assert.match(storageBody, /<ac:structured-macro ac:name="status" ac:schema-version="1"><ac:parameter ac:name="colour">Red<\/ac:parameter><ac:parameter ac:name="title">CLASS I<\/ac:parameter>/);
  assert.match(storageBody, /ac:name="warning"/);
  assert.match(storageBody, /ac:name="info"/);
  assert.match(storageBody, /ac:name="note"/);
  assert.ok(storageBody.includes(`<a href="${SITE_URL}/wiki/spaces/MFG/pages/1001">SOP-ASM-014 Battery Pack Final Assembly</a>`));
  assert.ok(storageBody.includes('Impact analysis: risk &lt;critical&gt; &amp; Class I'));
  assert.ok(storageBody.includes('LEDGER VERIFIED'));
  assert.ok(storageBody.includes('APPROVED'));
  assert.ok(storageBody.includes(`<code>${e1.hash.slice(0, 12)}</code>`));
  assert.ok(storageBody.includes('not legal or regulatory advice'));
  assert.ok(storageBody.includes('JSM not installed'));
  assert.ok(COMPLIANCE_DISCLAIMER.length > 50);
  assertWellFormed(storageBody);
});

test('audit report flags a tampered ledger and survives minimal input', () => {
  const analysis = runAnalysis();
  const e1 = createLedgerEvent(null, { ecoKey: 'ENG-42', type: 'ECO_ANALYZED', summary: 'ok' }, '2026-12-05T10:00:00.000Z');
  const forged = { ...e1, summary: 'forged' };
  const r = buildAuditReport({ analysis, ledger: [forged], siteUrl: SITE_URL });
  assert.ok(r.storageBody.includes('LEDGER TAMPERED'));
  assert.ok(r.storageBody.includes('Verification failed at seq 1'));
  assertWellFormed(r.storageBody);

  const minimal = buildAuditReport({});
  assert.match(minimal.title, /SIMULATION/);
  assertWellFormed(minimal.storageBody);
  assertWellFormed(buildAuditReport(null).storageBody);
});

test('redline for the fixture SOP is well-formed storage XHTML', () => {
  const r = buildRedline({ storageBody: SOP_ASM_014, currentPart: 'BC-X200', proposedPart: 'BC-Y350', ecoKey: 'ENG-42', ecoUrl: `${SITE_URL}/browse/ENG-42?a=1&b=2`, pageTitle: 'SOP-ASM-014 <draft>' });
  assert.ok(r.html.includes('?a=1&amp;b=2'));
  assertWellFormed(r.html);
});
