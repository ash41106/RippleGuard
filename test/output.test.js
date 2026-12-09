import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRedline,
  extractTextSnippets,
  createLedgerEvent,
  verifyLedger,
  canonicalJSON,
  computeEventHash,
  GENESIS_HASH,
  LEDGER_EVENT_TYPES,
  buildGraph,
  templateNarrative,
  buildNarrativeMessages,
  adfToText,
  textToAdf,
  adf,
  storageToText,
  escapeXml,
} from '../src/domain/index.js';
import { SOP_ASM_014, BOM_ES300, IMPACTS } from './fixtures/sample.js';

// ---------------------------------------------------------------- redline

test('buildRedline finds paragraphs, rows and list items containing the part', () => {
  const r = buildRedline({ storageBody: SOP_ASM_014, currentPart: 'BC-X200', proposedPart: 'BC-Y350', ecoKey: 'ENG-42', ecoUrl: 'https://x.atlassian.net/browse/ENG-42', pageTitle: 'SOP-ASM-014' });
  assert.equal(r.count, 3); // step 7 paragraph, table row, list item (CDATA code is not a block)
  assert.match(r.changes[0].before, /Fit the main connector BC-X200 .* 4\.5 Nm & mark/);
  assert.match(r.changes[0].after, /Fit the main connector BC-Y350/);
  assert.equal(r.changes[1].before, '7 | BC-X200 main connector | 4.5 Nm');
  assert.equal(r.changes[1].after, '7 | BC-Y350 main connector | 4.5 Nm');
  assert.equal(r.changes[2].before, 'Verify BC-X200 latch is engaged <audible click>.');
  assert.match(r.html, /<a href="https:\/\/x\.atlassian\.net\/browse\/ENG-42">ENG-42<\/a>/);
  assert.match(r.html, /<span style="color: rgb\(191,38,0\);"><s>BC-X200<\/s><\/span>/);
  assert.match(r.html, /<span style="color: rgb\(0,102,68\);"><strong>BC-Y350<\/strong><\/span>/);
  assert.match(r.html, /<th>Before<\/th><th>After<\/th>/);
  assert.equal(r.truncated, false);
});

test('buildRedline escapes <, > and & and stays well-formed', () => {
  const body = '<p>Torque BC-X200 &lt;5 Nm &amp; check &quot;latch&quot; > OK <script>alert(1)</script></p>';
  const r = buildRedline({ storageBody: body, currentPart: 'BC-X200', proposedPart: 'BC-Y350', ecoKey: 'E<1>', pageTitle: 'A & B' });
  assert.equal(r.count, 1);
  assert.equal(r.changes[0].before, 'Torque BC-X200 <5 Nm & check "latch" > OK alert(1)');
  assert.ok(r.html.includes('&lt;5 Nm &amp; check &quot;latch&quot; &gt; OK'));
  assert.ok(!r.html.includes('<script>'));
  assert.ok(r.html.includes('<strong>E&lt;1&gt;</strong>'));
  assert.ok(r.html.includes('<em>A &amp; B</em>'));
  // every & in the output must be an entity
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|#39;)/.test(r.html));
});

test('buildRedline: case-insensitive word-boundary match, TBD, cap and empty input', () => {
  const r = buildRedline({ storageBody: '<p>use bc-x200 here</p><p>BC-X2000 is different</p><p>XBC-X200 no</p>', currentPart: 'BC-X200' });
  assert.equal(r.count, 1);
  assert.equal(r.changes[0].after, 'use TBD here');
  assert.match(r.html, /not yet defined \(TBD\)/);
  const many = Array.from({ length: 30 }, (_, i) => `<p>Line ${i} BC-X200</p>`).join('');
  const capped = buildRedline({ storageBody: many, currentPart: 'BC-X200', proposedPart: 'BC-Y350' });
  assert.equal(capped.count, 20);
  assert.equal(capped.totalMatches, 30);
  assert.equal(capped.truncated, true);
  assert.match(capped.html, /Showing 20 of 30/);
  const none = buildRedline({});
  assert.equal(none.count, 0);
  assert.match(none.html, /No occurrences/);
  assert.equal(buildRedline(null).count, 0);
  // $ in the replacement is literal
  assert.equal(buildRedline({ storageBody: '<p>BC-X200</p>', currentPart: 'BC-X200', proposedPart: 'A$&B' }).changes[0].after, 'A$&B');
});

test('extractTextSnippets returns context windows', () => {
  const s = extractTextSnippets(BOM_ES300, 'bc-x200', 20);
  assert.equal(s.length, 1);
  assert.equal(s[0].part, 'BC-X200');
  assert.match(s[0].snippet, /20 \| BC-X200 \| Main HV/);
  assert.deepEqual(extractTextSnippets('', 'BC-X200'), []);
  assert.deepEqual(extractTextSnippets('<p>x</p>', ''), []);
  const merged = extractTextSnippets('<p>BC-X200 and BC-X200</p>', 'BC-X200');
  assert.equal(merged.length, 1);
  const cdata = extractTextSnippets(SOP_ASM_014, 'BC-X200', 30);
  assert.ok(cdata.some((x) => x.snippet.includes('torque_check(BC-X200) < 5.0')));
});

test('storageToText and escapeXml', () => {
  assert.equal(storageToText('<table><tr><td>a</td><td>b &amp; c</td></tr></table><p>x<br/>y</p>'), 'a | b & c\nx y');
  assert.equal(escapeXml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  assert.equal(escapeXml(null), '');
  assert.equal(escapeXml('a\u0001b'), 'ab');
});

// ---------------------------------------------------------------- ledger

const TS = ['2026-12-05T10:00:00.000Z', '2026-12-05T10:05:00.000Z', '2026-12-05T11:00:00.000Z'];
function chain() {
  const e1 = createLedgerEvent(null, { ecoKey: 'ENG-42', type: 'ECO_ANALYZED', actorAccountId: 'u1', summary: 'Analyzed', data: { risk: 92, parts: ['BC-X200'] } }, TS[0]);
  const e2 = createLedgerEvent(e1, { ecoKey: 'ENG-42', type: 'APPROVALS_CREATED', actorAccountId: 'u1', summary: 'Created 6 approvals', data: { count: 6 } }, TS[1]);
  const e3 = createLedgerEvent(e2, { type: 'GATE_BLOCKED', summary: 'Blocked', data: { pending: ['quality'] } }, TS[2]);
  return [e1, e2, e3];
}

test('storageToText decodes engineering entities and keeps escaped literals', () => {
  assert.equal(storageToText('<p>2.10 &plusmn; 0.05 mm, &ge; 50 N, 12.0 &times; 8.0 &micro;m</p>'), '2.10 ± 0.05 mm, ≥ 50 N, 12.0 × 8.0 µm');
  assert.equal(storageToText('<p>&amp;plusmn; and &unknown;</p>'), '&plusmn; and &unknown;');
});

test('canonicalJSON sorts keys recursively and is stable', () => {
  assert.equal(canonicalJSON({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: undefined } }), '{"a":{"d":[3,{"y":2,"z":1}]},"b":1}');
  assert.equal(canonicalJSON({ a: NaN, b: [undefined], c: new Date('2026-01-01T00:00:00Z') }), '{"a":null,"b":[null],"c":"2026-01-01T00:00:00.000Z"}');
  const cyclic = { a: 1 };
  cyclic.self = cyclic;
  assert.equal(canonicalJSON(cyclic), '{"a":1,"self":null}');
  assert.equal(canonicalJSON(undefined), 'null');
});

test('createLedgerEvent chains from genesis with the contract hash formula', () => {
  const [e1, e2, e3] = chain();
  assert.equal(GENESIS_HASH, '0'.repeat(64));
  assert.equal(e1.seq, 1);
  assert.equal(e1.prevHash, GENESIS_HASH);
  assert.match(e1.hash, /^[0-9a-f]{64}$/);
  assert.equal(e2.seq, 2);
  assert.equal(e2.prevHash, e1.hash);
  assert.equal(e3.ecoKey, 'ENG-42'); // inherited from previous event
  assert.equal(e3.actorAccountId, null);
  assert.equal(e1.hash, computeEventHash(e1));
  // deterministic
  assert.equal(chain()[2].hash, e3.hash);
  assert.ok(LEDGER_EVENT_TYPES.includes('SIMULATION_CONVERTED'));
  // default timestamp is ISO
  assert.match(createLedgerEvent(null, { ecoKey: 'A-1', type: 'ECO_ANALYZED' }).ts, /^\d{4}-\d\d-\d\dT/);
});

test('verifyLedger validates intact chains and survives JSON round-trip', () => {
  const events = JSON.parse(JSON.stringify(chain()));
  const v = verifyLedger(events);
  assert.deepEqual(v, { valid: true, count: 3, brokenAt: null, headHash: events[2].hash, reason: null });
  assert.equal(verifyLedger([events[2], events[0], events[1]]).valid, true); // order-independent input
  assert.deepEqual(verifyLedger([]), { valid: true, count: 0, brokenAt: null, headHash: GENESIS_HASH, reason: null });
  assert.equal(verifyLedger(null).valid, true);
});

test('verifyLedger detects tampering, deletion and re-chaining', () => {
  const mutated = chain();
  mutated[1].data.count = 1; // edit a past event
  const v = verifyLedger(mutated);
  assert.equal(v.valid, false);
  assert.equal(v.brokenAt, 2);
  assert.equal(v.headHash, mutated[0].hash);
  assert.match(v.reason, /Hash mismatch/);

  const summary = chain();
  summary[0].summary = 'Something else';
  assert.equal(verifyLedger(summary).brokenAt, 1);

  const rehashed = chain();
  rehashed[1].summary = 'forged';
  rehashed[1].hash = computeEventHash(rehashed[1]); // attacker recomputes one hash...
  assert.equal(verifyLedger(rehashed).brokenAt, 3); // ...but the next link breaks

  const deleted = chain();
  deleted.splice(1, 1);
  assert.equal(verifyLedger(deleted).brokenAt, 3);

  const noGenesis = chain().slice(1);
  assert.equal(verifyLedger(noGenesis).valid, false);
});

// ---------------------------------------------------------------- graph

test('buildGraph builds typed, coloured nodes and edges', () => {
  const g = buildGraph({
    ecoKey: 'ENG-42',
    ecoUrl: 'https://x/browse/ENG-42',
    profile: { title: 'Replace connector', currentPart: 'BC-X200', proposedPart: 'BC-Y350' },
    parts: { current: 'BC-X200', proposed: 'BC-Y350', all: ['BC-X200', 'BC-Y350'] },
    impacts: IMPACTS,
    departments: [
      { id: 'quality', label: 'Quality', required: true, approver: { accountId: 'a', displayName: 'Aiko Tanaka' }, leadDays: 3 },
      { id: 'safety', label: 'Safety', required: true, approver: null, leadDays: 4 },
      { id: 'regulatory', label: 'Regulatory Affairs', required: false, approver: null, leadDays: 10 },
    ],
    risk: { score: 92, band: 'critical' },
    classification: { changeClass: 'I' },
  });
  const byId = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  assert.equal(byId['eco:ENG-42'].color, 'green');
  assert.equal(byId['eco:ENG-42'].severity, 0.92);
  assert.equal(byId['part:BC-X200'].color, 'gray');
  assert.equal(byId['doc:1001'].color, 'red');
  assert.equal(byId['doc:1001'].type, 'document');
  assert.equal(byId['ticket:PO-44817'].color, 'yellow');
  assert.equal(byId['ticket:SUP-311'].color, 'gray'); // done
  assert.equal(byId['approver:quality'].color, 'blue');
  assert.equal(byId['approver:quality'].label, 'Aiko Tanaka');
  assert.equal(byId['approver:safety'].label, 'Safety (unassigned)');
  assert.equal(byId['approver:regulatory'], undefined);
  assert.equal(byId['conflict:ENG-50'].color, 'purple');
  for (const n of g.nodes) assert.ok(n.severity >= 0 && n.severity <= 1, n.id);
  const has = (s, t, l) => g.edges.some((e) => e.source === s && e.target === t && (!l || e.label === l));
  assert.ok(has('eco:ENG-42', 'part:BC-X200', 'changes'));
  assert.ok(has('eco:ENG-42', 'part:BC-Y350', 'introduces'));
  assert.ok(has('part:BC-X200', 'doc:1001', 'used in'));
  assert.ok(has('doc:1001', 'doc:1004', 'links to')); // depth-2 doc linked to parent
  assert.ok(has('eco:ENG-42', 'ticket:PO-44817', 'open order'));
  assert.ok(has('eco:ENG-42', 'approver:quality', 'Quality'));
  assert.ok(has('eco:ENG-42', 'conflict:ENG-50', 'conflicts on BC-X200'));
  // every edge references existing nodes, ids unique
  const ids = new Set(g.nodes.map((n) => n.id));
  assert.equal(ids.size, g.nodes.length);
  assert.ok(g.edges.every((e) => ids.has(e.source) && ids.has(e.target)));
  // SOP with 4 safety signals is more severe than the BOM with 1
  assert.ok(byId['doc:1001'].severity > byId['doc:1003'].severity);
});

test('buildGraph handles empty input', () => {
  const g = buildGraph(undefined);
  assert.equal(g.nodes.length, 1);
  assert.equal(g.nodes[0].id, 'eco:SIMULATION');
  assert.deepEqual(g.edges, []);
});

// ---------------------------------------------------------------- narrative

test('templateNarrative writes 3-6 grounded sentences', () => {
  const a = {
    ecoKey: 'ENG-42',
    profile: { currentPart: 'BC-X200', proposedPart: 'BC-Y350', productLine: 'ES-300 Scooter', fff: { fit: true, function: true }, interchangeable: false, safetyCritical: true },
    classification: { changeClass: 'I', requalification: ['FAI'] },
    impacts: IMPACTS,
    risk: { score: 100, band: 'critical', factors: [{ label: 'Class I (major) change' }, { label: 'Safety-critical item' }, { label: 'Conflicting open ECOs' }] },
    departments: [{ id: 'quality', label: 'Quality', required: true }, { id: 'safety', label: 'Safety', required: true }],
    delay: { days: 16 },
    disposition: { effectivity: { advice: 'Serial effectivity from ES3-2601000: record as-built configuration. More.' } },
  };
  const n = templateNarrative(a);
  const sentences = n.split(/(?<=\.)\s+(?=[A-Z])/);
  assert.ok(sentences.length >= 3 && sentences.length <= 6, n);
  assert.match(n, /^ENG-42 replaces BC-X200 with BC-Y350 on the ES-300 Scooter and is classified Class I \(major\) because fit and function are affected/);
  assert.match(n, /PO-44817/);
  assert.match(n, /100\/100 \(critical\)/);
  assert.match(n, /Quality and Safety/);
  assert.match(n, /16 working days/);
  assert.match(n, /ENG-50/);
  const empty = templateNarrative({});
  assert.ok(empty.length > 10);
  assert.ok(templateNarrative(null).length > 10);
  assert.match(templateNarrative({ profile: { changeType: 'documentation' }, classification: { changeClass: 'II' } }), /Class II \(minor\)/);
});

test('buildNarrativeMessages returns system + user messages with compact JSON facts', () => {
  const msgs = buildNarrativeMessages({ ecoKey: 'ENG-42', profile: { currentPart: 'BC-X200' }, impacts: IMPACTS, risk: { score: 80, band: 'critical', factors: [] } });
  assert.equal(msgs.length, 2);
  assert.equal(msgs[0].role, 'system');
  assert.equal(msgs[1].role, 'user');
  assert.match(msgs[0].content, /120 words/);
  assert.match(msgs[0].content, /Do not invent/);
  const json = JSON.parse(msgs[1].content.split('\n')[1]);
  assert.equal(json.eco, 'ENG-42');
  assert.equal(json.currentPart, 'BC-X200');
  assert.equal(json.conflicts[0].key, 'ENG-50');
  assert.ok(!msgs[1].content.includes('\n  ')); // compact
  assert.equal(buildNarrativeMessages(undefined).length, 2);
});

// ---------------------------------------------------------------- ADF

test('adfToText handles the common node types', () => {
  const doc = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Line 1' }, { type: 'hardBreak' }, { type: 'text', text: 'Line 2 ' }, { type: 'mention', attrs: { id: 'u1', text: '@Ann' } }, { type: 'text', text: ' ' }, { type: 'inlineCard', attrs: { url: 'https://x/browse/A-1' } }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'b' }] }] }] },
      { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'H1' }] }] }, { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'H2' }] }] }] }, { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'c1' }] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'c2' }] }] }] }] },
      { type: 'codeBlock', content: [{ type: 'text', text: 'x = 1' }] },
      { type: 'panel', attrs: { panelType: 'info' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'note' }] }] },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: {} }] },
    ],
  };
  assert.equal(adfToText(doc), 'Title\n\nLine 1\nLine 2 @Ann https://x/browse/A-1\n\n- a\n- b\n\n1. one\n\nH1 | H2\nc1 | c2\n\nx = 1\n\nnote');
  assert.equal(adfToText(null), '');
  assert.equal(adfToText('plain'), 'plain');
  assert.equal(adfToText({ type: 'mention', attrs: { id: 'abc' } }), '@abc');
  assert.equal(adfToText({ type: 'weird', content: [{ type: 'text', text: 'ok' }] }), 'ok');
});

test('textToAdf splits paragraphs and lines; round-trips through adfToText', () => {
  const d = textToAdf('Para one\nline two\n\n\nPara two');
  assert.equal(d.type, 'doc');
  assert.equal(d.version, 1);
  assert.equal(d.content.length, 2);
  assert.deepEqual(d.content[0].content, [{ type: 'text', text: 'Para one' }, { type: 'hardBreak' }, { type: 'text', text: 'line two' }]);
  assert.equal(adfToText(d), 'Para one\nline two\n\nPara two');
  assert.deepEqual(textToAdf(''), { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [] }] });
  assert.equal(textToAdf(null).content.length, 1);
  // no empty text nodes
  assert.ok(textToAdf('a\n\nb\n').content.every((p) => p.content.every((n) => n.type !== 'text' || n.text.length > 0)));
});

test('adf builders produce valid ADF', () => {
  const d = adf.doc(
    adf.h(2, 'RippleGuard'),
    adf.p('Risk ', adf.strong('critical'), ' see ', adf.link('ENG-42', 'https://x/browse/ENG-42')),
    adf.bullets(['one', [adf.strong('two')]]),
    adf.table([['Dept', 'Approver'], ['Quality', 'Ann'], ['Safety', null]]),
    adf.panel('warning', 'Blocked'),
    'plain string block',
  );
  assert.equal(d.type, 'doc');
  assert.equal(d.content[0].attrs.level, 2);
  assert.deepEqual(d.content[1].content[1], { type: 'text', text: 'critical', marks: [{ type: 'strong' }] });
  assert.deepEqual(d.content[1].content[3].marks, [{ type: 'link', attrs: { href: 'https://x/browse/ENG-42' } }]);
  assert.equal(d.content[2].type, 'bulletList');
  assert.equal(d.content[2].content[0].type, 'listItem');
  assert.equal(d.content[2].content[0].content[0].type, 'paragraph');
  assert.equal(d.content[3].content[0].content[0].type, 'tableHeader');
  assert.equal(d.content[3].content[1].content[0].type, 'tableCell');
  assert.deepEqual(d.content[3].content[2].content[1].content, [{ type: 'paragraph', content: [] }]);
  assert.equal(d.content[4].attrs.panelType, 'warning');
  assert.equal(d.content[4].content[0].type, 'paragraph');
  assert.equal(d.content[5].type, 'paragraph');
  assert.equal(adf.panel('bogus').attrs.panelType, 'info');
  assert.equal(adf.h(99, 'x').attrs.level, 6);
  assert.equal(adf.strong(''), null);
  assert.equal(adfToText(d).includes('Quality | Ann'), true);
  // no empty text nodes anywhere
  const walk = (n) => (n.type === 'text' ? assert.ok(n.text.length > 0) : (n.content || []).forEach(walk));
  walk(d);
});
