import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  mergeConfig,
  normalizePart,
  normaliseFramework,
  extractParts,
  parseChangeIntent,
  detectSafetySignals,
  detectFffHints,
  classifyDocKind,
  inferProfile,
  inferChangeType,
  normalizeProfile,
} from '../src/domain/index.js';
import { ECO_ISSUE } from './fixtures/sample.js';

// ---------------------------------------------------------------- config

test('DEFAULT_CONFIG matches the contract and is frozen', () => {
  const re = new RegExp(DEFAULT_CONFIG.partNumberPattern, 'gi');
  for (const p of ['BC-X200', 'SCR-M3-08', 'STM32F103C8T6', '100-12345-01', 'CM-21700-13S4P', '6205-2RS']) {
    assert.ok(`see ${p} now`.match(re)?.includes(p), p);
  }
  assert.deepEqual(DEFAULT_CONFIG.ecoDetection.labels, ['eco', 'rippleguard']);
  assert.deepEqual(DEFAULT_CONFIG.gatedStatuses, ['Ready for Production', 'Released', 'Done', 'Closed', 'Implemented']);
  assert.equal(DEFAULT_CONFIG.departments.regulatory.leadDays, 10);
  assert.equal(DEFAULT_CONFIG.departments.documentControl.label, 'Document Control');
  assert.deepEqual(DEFAULT_CONFIG.frameworks, ['ISO9001']);
  assert.equal(DEFAULT_CONFIG.ai.model, 'claude-haiku-4-5-20251001');
  assert.equal(DEFAULT_CONFIG.approvalLabel, 'rippleguard-approval');
  assert.ok(Object.isFrozen(DEFAULT_CONFIG.departments.quality));
});

test('mergeConfig deep merges, replaces arrays and returns a mutable copy', () => {
  const cfg = mergeConfig({
    gatedStatuses: ['Released'],
    departments: { quality: { approvers: [{ accountId: 'a1', displayName: 'Ann' }] } },
    ai: { narratives: false },
  });
  assert.deepEqual(cfg.gatedStatuses, ['Released']);
  assert.equal(cfg.departments.quality.label, 'Quality');
  assert.equal(cfg.departments.quality.leadDays, 3);
  assert.deepEqual(cfg.departments.quality.approvers, [{ accountId: 'a1', displayName: 'Ann' }]);
  assert.equal(cfg.departments.procurement.leadDays, 5);
  assert.equal(cfg.ai.narratives, false);
  assert.equal(cfg.ai.model, 'claude-haiku-4-5-20251001');
  cfg.frameworks.push('ISO13485');
  assert.deepEqual(DEFAULT_CONFIG.frameworks, ['ISO9001']);
});

test('mergeConfig tolerates junk and invalid values', () => {
  assert.deepEqual(mergeConfig(null).frameworks, ['ISO9001']);
  assert.deepEqual(mergeConfig('nope').gatedStatuses, DEFAULT_CONFIG.gatedStatuses);
  const cfg = mergeConfig({ partNumberPattern: '([unclosed', requireAnalysisBeforeRelease: 'yes', gatedStatuses: 'Done', frameworks: ['iso 13485', 'bogus', 'ISO-9001'] });
  assert.equal(cfg.partNumberPattern, DEFAULT_CONFIG.partNumberPattern);
  assert.equal(cfg.requireAnalysisBeforeRelease, true);
  assert.deepEqual(cfg.gatedStatuses, DEFAULT_CONFIG.gatedStatuses);
  assert.deepEqual(cfg.frameworks, ['ISO13485', 'ISO9001']);
  const custom = mergeConfig({ departments: { finance: { approvers: [] } } });
  assert.equal(custom.departments.finance.label, 'finance');
  assert.equal(custom.departments.finance.leadDays, 3);
  assert.equal(mergeConfig({ __proto__: { polluted: true } }).polluted, undefined);
});

test('normalizePart and normaliseFramework', () => {
  assert.equal(normalizePart('bc-x200'), 'BC_X200');
  assert.equal(normalizePart(' AB 12/3 '), 'AB_12_3');
  assert.equal(normalizePart(null), '');
  assert.equal(normaliseFramework('21 CFR 820'), 'QMSR');
  assert.equal(normaliseFramework('IATF 16949'), 'IATF16949');
  assert.equal(normaliseFramework('AS9100D'), 'AS9100');
  assert.equal(normaliseFramework(''), null);
});

// ---------------------------------------------------------------- extractParts

test('extractParts returns unique upper-case parts in order of appearance', () => {
  assert.deepEqual(extractParts('Use BC-X200, then BC-Y350; BC-X200 again'), ['BC-X200', 'BC-Y350']);
  assert.deepEqual(extractParts('Item CL-21700-50 and BM-S410'), ['CL-21700-50', 'BM-S410']);
});

test('extractParts ignores standards, doc ids, excluded keys and common false positives', () => {
  const text = 'Per ISO-9001, IEC62133, UL2271, AS9100, IATF16949, EN50604 and IPC-610 see SOP-ASM-014, WI-TST-022, RFC-1234, PO-44817, ENG-42, IP67, M10 bolts. Part BC-X200.';
  assert.deepEqual(extractParts(text, undefined, ['ENG-42']), ['BC-X200']);
  assert.deepEqual(extractParts('ENG-42 ENG-50 BC-X200', undefined, ['PROJECT:ENG']), ['BC-X200']);
  assert.deepEqual(extractParts('ENG-42 BC-X200', undefined, 'eng-42'), ['BC-X200']);
});

test('extractParts handles empty/odd input and custom patterns', () => {
  assert.deepEqual(extractParts(''), []);
  assert.deepEqual(extractParts(null), []);
  assert.deepEqual(extractParts(42), []);
  assert.deepEqual(extractParts('P/N 123-4567-01 and 999-0001', '\\b\\d{3}-\\d{4}(?:-\\d{2})?\\b'), ['123-4567-01', '999-0001']);
  assert.deepEqual(extractParts('BC-X200', /\bBC-[A-Z]\d+\b/), ['BC-X200']);
  assert.deepEqual(extractParts('BC-X200', '(('), ['BC-X200']); // invalid pattern falls back to default
});

// ---------------------------------------------------------------- parseChangeIntent

test('parseChangeIntent understands every documented phrasing', () => {
  const cases = [
    ['Replace BC-X200 with BC-Y350', 'replace'],
    ['Replace connector BC-X200 on the pack by BC-Y350', 'replace'],
    ['BC-X200 -> BC-Y350', 'replace'],
    ['BC-X200->BC-Y350', 'replace'],
    ['BC-X200 => BC-Y350', 'replace'],
    ['BC-X200 → BC-Y350', 'replace'],
    ['BC-X200→BC-Y350', 'replace'],
    ['BC-X200 to BC-Y350', 'change'],
    ['Change from BC-X200 to BC-Y350', 'change'],
    ['Upgrade BC-X200 to BC-Y350', 'change'],
    ['Current part: BC-X200\nProposed part: BC-Y350', 'replace'],
    ['Old P/N: BC-X200 / New P/N: BC-Y350', 'replace'],
    ['Supersede BC-X200 by BC-Y350', 'supersede'],
    ['BC-Y350 supersedes BC-X200', 'supersede'],
    ['BC-X200 is replaced by BC-Y350', 'supersede'],
    ['Substitute BC-Y350 for BC-X200', 'substitute'],
    ['Swap BC-X200 for BC-Y350', 'replace'],
  ];
  for (const [text, verb] of cases) {
    const r = parseChangeIntent(text);
    assert.equal(r.currentPart, 'BC-X200', text);
    assert.equal(r.proposedPart, 'BC-Y350', text);
    assert.equal(r.verb, verb, text);
  }
});

test('parseChangeIntent: removal, addition, fallbacks and empty input', () => {
  assert.deepEqual(parseChangeIntent('Obsolete BC-X200 immediately'), { currentPart: 'BC-X200', proposedPart: null, verb: 'remove' });
  assert.deepEqual(parseChangeIntent('Add BC-Y350 ferrite'), { currentPart: null, proposedPart: 'BC-Y350', verb: 'add' });
  assert.deepEqual(parseChangeIntent('Parts BC-X200 and BC-Y350 involved'), { currentPart: 'BC-X200', proposedPart: 'BC-Y350', verb: 'change' });
  assert.deepEqual(parseChangeIntent('Tighten tolerance on BC-X200'), { currentPart: 'BC-X200', proposedPart: null, verb: 'modify' });
  assert.deepEqual(parseChangeIntent(''), { currentPart: null, proposedPart: null, verb: null });
  assert.deepEqual(parseChangeIntent(undefined), { currentPart: null, proposedPart: null, verb: null });
  // standards are never treated as parts
  assert.deepEqual(parseChangeIntent('Move from ISO-9001 to ISO-13485'), { currentPart: null, proposedPart: null, verb: null });
  // excluded keys honoured
  assert.equal(parseChangeIntent('ENG-42: replace BC-X200 with BC-Y350', undefined, ['ENG-42']).currentPart, 'BC-X200');
});

// ---------------------------------------------------------------- signals, FFF, doc kind

test('detectSafetySignals finds canonical signals in order', () => {
  const s = detectSafetySignals('High voltage 84 V pack, lithium cells, torque to 4.5 Nm, ESD wrist strap, UL94 V-0 flammability, crimp pull test, CTQ, safety-critical, IEC 62133, thermal runaway, PPE, lockout/tagout');
  assert.deepEqual(s, ['high voltage', 'lithium battery', 'thermal runaway', 'torque', 'ESD', 'flammability', 'crimp/pull test', 'critical-to-quality', 'safety-critical', 'UL/IEC 62133', 'PPE', 'lockout/tagout']);
  assert.deepEqual(detectSafetySignals('Fix a typo in the drawing title block'), []);
  assert.deepEqual(detectSafetySignals(null), []);
  assert.deepEqual(detectSafetySignals('12 V accessory socket'), []);
  assert.deepEqual(detectSafetySignals('48V system'), []);
  assert.deepEqual(detectSafetySignals('72V system'), ['high voltage']);
});

test('detectFffHints maps keywords and honours negation', () => {
  assert.deepEqual(detectFffHints('Different footprint and pinout'), { form: true, fit: true, function: false });
  assert.deepEqual(detectFffHints('Higher current rating'), { form: false, fit: false, function: true });
  assert.deepEqual(detectFffHints('Same footprint, same pinout; higher current rating'), { form: false, fit: false, function: true });
  assert.deepEqual(detectFffHints('Form, fit and function unchanged. Drop-in replacement.'), { form: false, fit: false, function: false });
  assert.deepEqual(detectFffHints('Correct typo on drawing'), { form: false, fit: false, function: false });
  assert.deepEqual(detectFffHints(''), { form: false, fit: false, function: false });
  assert.deepEqual(detectFffHints(undefined), { form: false, fit: false, function: false });
});

test('classifyDocKind by title and labels', () => {
  assert.equal(classifyDocKind('SOP-ASM-014 Battery Pack Final Assembly'), 'sop');
  assert.equal(classifyDocKind('WI-TST-022 End-of-Line HV Insulation Test'), 'work-instruction');
  assert.equal(classifyDocKind('ES-300 Battery Pack BOM (Rev F)'), 'bom');
  assert.equal(classifyDocKind('Pack Assembly BOM'), 'bom');
  assert.equal(classifyDocKind('Connector Pull Test Procedure'), 'test-procedure');
  assert.equal(classifyDocKind('BC-Y350 Spec'), 'spec');
  assert.equal(classifyDocKind('Busbar Bracket Drawing'), 'drawing');
  assert.equal(classifyDocKind('Pack Assembly'), 'sop');
  assert.equal(classifyDocKind('Team lunch notes'), 'other');
  assert.equal(classifyDocKind('Anything', ['work-instruction']), 'work-instruction');
  assert.equal(classifyDocKind('Anything', [{ name: 'bom' }]), 'bom');
  assert.equal(classifyDocKind(null, null), 'other');
});

// ---------------------------------------------------------------- inference

test('inferChangeType follows keyword rules', () => {
  assert.equal(inferChangeType('Second-source the connector from a new vendor'), 'supplier');
  assert.equal(inferChangeType('Change plating material from tin to nickel alloy'), 'material');
  assert.equal(inferChangeType('Increase cure time and update the torque fixture'), 'process');
  assert.equal(inferChangeType('Fix typo in drawing'), 'documentation');
  assert.equal(inferChangeType('Update IFU label marking'), 'labeling');
  assert.equal(inferChangeType('Firmware update for BMS'), 'software');
  assert.equal(inferChangeType('Replace connector with new footprint'), 'design');
  assert.equal(inferChangeType(''), 'design');
});

test('inferProfile builds a complete EcoProfile from ADF description', () => {
  const p = inferProfile(ECO_ISSUE, mergeConfig({}));
  assert.equal(p.ecoKey, 'ENG-42');
  assert.equal(p.currentPart, 'BC-X200');
  assert.equal(p.proposedPart, 'BC-Y350');
  assert.ok(!p.additionalParts.includes('ES-300'));
  assert.equal(p.productLine, 'ES-300 Scooter');
  assert.equal(p.changeType, 'design');
  assert.deepEqual(p.fff, { form: true, fit: true, function: true });
  assert.equal(p.interchangeable, false);
  assert.equal(p.safetyCritical, true);
  assert.deepEqual(p.regulatoryFrameworks, ['ISO9001']);
  assert.equal(p.regulated, false);
  assert.deepEqual(p.effectivity, { type: 'serial', value: 'ES3-2601000' });
  assert.deepEqual(p.inventory, [
    { location: 'stores', qty: 1200 },
    { location: 'wip', qty: 340 },
    { location: 'supplier', qty: 5000 },
    { location: 'field', qty: 4300 },
  ]);
  assert.match(p.reason, /overheating/);
  assert.equal(p.source, 'inferred');
});

test('inferProfile: documentation-only, regulated frameworks and empty input', () => {
  const doc = inferProfile({ key: 'QA-7', summary: 'Fix typo on drawing for BC-X200', description: 'Editorial only.' }, {});
  assert.equal(doc.changeType, 'documentation');
  assert.deepEqual(doc.fff, { form: false, fit: false, function: false });
  assert.equal(doc.interchangeable, true);
  assert.equal(doc.effectivity.type, 'use-up');

  const med = inferProfile({ summary: 'Change resin material of housing HS-1020 to HS-1030', description: 'ISO 13485 device, FDA QMSR applies. Effectivity: 2027-03-01' }, { frameworks: ['ISO9001'] });
  assert.deepEqual(med.regulatoryFrameworks, ['ISO9001', 'ISO13485', 'QMSR']);
  assert.equal(med.regulated, true);
  assert.equal(med.changeType, 'material');
  assert.deepEqual(med.effectivity, { type: 'date', value: '2027-03-01' });

  const empty = inferProfile(undefined, undefined);
  assert.equal(empty.ecoKey, null);
  assert.equal(empty.currentPart, null);
  assert.equal(empty.changeType, 'design');
  assert.deepEqual(empty.inventory, []);
});

test('normalizeProfile fills defaults and rejects bad values', () => {
  const p = normalizeProfile({ currentPart: ' bc-x200 ', changeType: 'nonsense', fff: { fit: 'yes' }, interchangeable: 'maybe', inventory: [{ location: 'moon', qty: 5 }, { location: 'wip', qty: -3 }] });
  assert.equal(p.currentPart, 'BC-X200');
  assert.equal(p.changeType, 'design');
  assert.deepEqual(p.fff, { form: false, fit: false, function: false });
  assert.equal(p.interchangeable, null);
  assert.deepEqual(p.inventory, [{ location: 'wip', qty: 0 }]);
  assert.equal(normalizeProfile(null).effectivity.type, 'date');
});

test('extractParts matches letter-suffixed part numbers like TRM-08A', () => {
  assert.deepStrictEqual(
    extractParts('Replace BC-X200 and TRM-08A with BC-Y350 per ISO-9001', undefined, ['ENG-42']),
    ['BC-X200', 'TRM-08A', 'BC-Y350']
  );
});

test('extraction handles digit-leading parts, labelled P/N numbers and negated safety text', async () => {
  const { extractParts, parseChangeIntent, detectSafetySignals } = await import('../src/domain/index.js');
  assert.deepEqual(parseChangeIntent('ECO: Replace 1N4148 with BAT54\nCurrent part: 1N4148\nProposed part: BAT54'), { currentPart: '1N4148', proposedPart: 'BAT54', verb: 'replace' });
  assert.ok(extractParts('Use 74HC595 shift register').includes('74HC595'));
  const n = parseChangeIntent('PN 7001234 replaced by 7001235. Flight-critical fastener');
  assert.equal(n.currentPart, '7001234');
  assert.equal(n.proposedPart, '7001235');
  assert.ok(detectSafetySignals('Flight-critical fastener').includes('safety-critical'));
  assert.deepEqual(detectSafetySignals('Not safety-critical. No high voltage.'), []);
  assert.deepEqual(detectSafetySignals('Safety critical: no'), []);
  assert.ok(detectSafetySignals('Must not exceed 60V').includes('high voltage'));
  assert.deepEqual(extractParts('Ordered 5000 pieces on 20261206 for 12345 units'), []);
});

test('dates, package names and reference designators are not parts; aerospace and connector formats are', async () => {
  const { extractParts, parseChangeIntent } = await import('../src/domain/index.js');
  assert.deepEqual(extractParts('Effective 2027-01-01, package TO-220 or SOT-23, resistor R15 and C102'), []);
  assert.ok(extractParts('Replace AN3-5A bolt with NAS6604-5').includes('AN3-5A'));
  assert.ok(extractParts('Connector 1-480424-0 to 2-480424-0').includes('1-480424-0'));
  const i = parseChangeIntent('Swap P/N 74HC595 for 74HC595PW');
  assert.equal(i.proposedPart, '74HC595PW');
});

test('realistic medical, aerospace and TI formats parse; lots, ASTM grades and JESD are not parts', async () => {
  const { extractParts, parseChangeIntent } = await import('../src/domain/index.js');
  const a = parseChangeIntent('Replace P/N 12345-6789 with 12345-6790');
  assert.deepEqual([a.currentPart, a.proposedPart], ['12345-6789', '12345-6790']);
  const b = parseChangeIntent('Stent REF 12345-001 to 12345-002 lot L2024-55');
  assert.deepEqual([b.currentPart, b.proposedPart], ['12345-001', '12345-002']);
  assert.ok(extractParts('Boeing 65B12345-1 bracket').includes('65B12345-1'));
  assert.ok(extractParts('Obsolete SN74LVC1G08DBVR; add SN74LVC1G08DCKR').includes('SN74LVC1G08DBVR'));
  assert.ok(extractParts('fuse 0451005.MRL').includes('0451005.MRL'));
  assert.deepEqual(extractParts('Per JESD22-A113 and ASTM A276, rod H1025'), []);
});

test('report numbers and alloy tempers are not parts; more part formats and phrasings are read', async () => {
  const { parseChangeIntent } = await import('../src/domain/extract.js');
  const { DEFAULT_CONFIG } = await import('../src/domain/config.js');
  const P = DEFAULT_CONFIG.partNumberPattern;
  assert.deepEqual(extractParts('BC-X200 failed, see RCA-88. Body 6061-T6.', P), ['BC-X200']);
  for (const [text, cur, next] of [
    ['Use BC-Y350 instead of BC-X200', 'BC-X200', 'BC-Y350'],
    ['Replace 43025-0400 with 43045-0412', '43025-0400', '43045-0412'],
    ['Replace O-ring 10045678 with 10045912', '10045678', '10045912'],
    ['please swap bc-x200 for bc-y350', 'BC-X200', 'BC-Y350'],
  ]) {
    const r = parseChangeIntent(text, P);
    assert.deepEqual([r.currentPart, r.proposedPart], [cur, next], text);
  }
});
