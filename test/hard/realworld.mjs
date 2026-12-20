/**
 * Real-world readiness test. Unlike `npm test` (does the code do what we designed?), this asks whether the design
 * survives a real hardware company: messy ECO text, hundreds of pages, attachments, outages, people gaming the gate.
 * Scenarios are scored, not asserted: a failure is a finding. Run: npm run test:hard
 */
import { installFakeSite, seedEco, approverConfig, signAll, adfDoc, FakeSite } from '../helpers/fakeForge.js';
import { inferProfile, mergeConfig } from '../../src/domain/index.js';
import { runAnalysis } from '../../src/services/analysis.js';
import { createApprovals, evaluateGate } from '../../src/services/approvalsService.js';
import { saveConfig, appendLedger, getLedgerWithVerification } from '../../src/services/storage.js';
import { productionGate } from '../../src/handlers/validator.js';
import { checkChangeImpact } from '../../src/handlers/actions.js';
import { ECOS, HOLDOUT } from './ecos.mjs';

console.log = ((orig) => (...a) => (typeof a[0] === 'string' && a[0].startsWith('#') ? orig(a.join(' ').slice(1)) : undefined))(console.log);
console.error = console.warn = console.info = () => {};
const say = (s) => console.log(`#${s}`);

/* ---- a stricter fake: search behaves like Confluence / Jira Cloud (token phrases, page size, next links) ---- */
const tokens = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');
const contains = (text, phrase) => ` ${tokens(text)} `.includes(` ${tokens(phrase)} `);
const strip = (h) => String(h).replace(/<[^>]+>/g, ' ');
const baseConfluence = FakeSite.prototype.confluence;
FakeSite.prototype.confluence = function (as, method, path, body, query) {
  if (path !== '/wiki/rest/api/search') return baseConfluence.call(this, as, method, path, body, query);
  const q = new URLSearchParams(query);
  const cql = q.get('cql') || '';
  const phrases = [...cql.matchAll(/~ "\\"([^"\\]+)\\""/g)].map((m) => m[1]);
  const types = /type\s+in\s*\(([^)]*)\)/.exec(cql)?.[1] || /type\s*=\s*"?(\w+)/.exec(cql)?.[1] || 'page';
  const ids = /id in \(([^)]+)\)/.exec(cql);
  const limit = Math.min(Number(q.get('limit') || 25), 100);
  const start = Number(q.get('cursor') || q.get('start') || 0);
  const readable = (id) => !(as === 'user' && this.hiddenPages.has(String(id)));
  const rows = [];
  for (const p of this.pages.values()) {
    if (!readable(p.id) || !/page/.test(types)) continue;
    if (ids ? !ids[1].includes(p.id) : phrases.length && !phrases.some((x) => contains(`${p.title} ${strip(p.body.storage.value)}`, x))) continue;
    rows.push({ content: { id: p.id, type: 'page', title: p.title, space: { key: 'MFG', name: 'Manufacturing' }, version: { number: 1, when: '2026-11-01' }, _links: { webui: p._links.webui } }, excerpt: strip(p.body.storage.value).slice(0, 200) });
  }
  for (const a of this.attachments || []) {
    if (!/attachment/.test(types) || !readable(a.pageId) || !phrases.some((x) => contains(`${a.title} ${a.text}`, x))) continue;
    rows.push({ content: { id: `att${a.id}`, type: 'attachment', title: a.title, space: { key: 'MFG', name: 'Manufacturing' }, container: { id: a.pageId, type: 'page', title: this.pages.get(a.pageId)?.title }, version: { number: 1, when: '2026-11-01' }, _links: { webui: `/pages/viewpageattachments.action?pageId=${a.pageId}` } }, excerpt: a.text.slice(0, 200) });
  }
  const slice = rows.slice(start, start + limit);
  const more = start + limit < rows.length;
  const res = { results: slice, start, limit, size: slice.length, totalSize: rows.length, _links: { base: 'https://acme.atlassian.net/wiki', ...(more ? { next: `/rest/api/search?cursor=${start + limit}&limit=${limit}` } : {}) } };
  return { ok: true, status: 200, statusText: '200', headers: { get: () => null }, text: async () => JSON.stringify(res), json: async () => res };
};
FakeSite.prototype.search = ((base) => function (jql, as) {
  if (!/text ~/.test(jql)) return base.call(this, jql, as);
  const phrases = [...jql.matchAll(/text ~ "\\"([^"\\]+)\\""/g)].map((x) => x[1]);
  const exclude = (jql.match(/key != ([A-Z]+-\d+)/) || [])[1];
  const textOf = (n) => (!n ? '' : typeof n === 'string' ? n : [n.text || '', ...(n.content || []).map(textOf)].join(' '));
  return [...this.issues.values()].filter((i) => this.visible(i, as) && i.key !== exclude && i.fields.status.statusCategory.key !== 'done' && phrases.some((p) => contains(`${i.fields.summary} ${textOf(i.fields.description)}`, p))).map((i) => structuredClone(i));
})(FakeSite.prototype.search);
const baseJira = FakeSite.prototype.jira;
FakeSite.prototype.jira = function (as, method, path, body, query) {
  if (path !== '/rest/api/3/search/jql') return baseJira.call(this, as, method, path, body, query);
  const all = this.search(body.jql, as);
  const at = Number(body.nextPageToken || 0);
  const n = Math.min(body.maxResults || 50, 100);
  const res = { issues: all.slice(at, at + n), ...(at + n < all.length ? { nextPageToken: String(at + n) } : {}) };
  return { ok: true, status: 200, statusText: '200', headers: { get: () => null }, text: async () => JSON.stringify(res), json: async () => res };
};

/* ---- scoring ---- */
const areas = [];
async function area(name, weight, scenarios) {
  const rows = [];
  for (const [label, points, fn] of scenarios) {
    let got = 0;
    let note = '';
    const t = Date.now();
    try {
      const r = await fn();
      got = r === true ? 1 : r === false ? 0 : r.score;
      note = r?.note || '';
    } catch (err) {
      note = `threw: ${String(err.message).slice(0, 160)}`;
    }
    rows.push({ label, points, got, note, ms: Date.now() - t });
  }
  const max = rows.reduce((s, r) => s + r.points, 0);
  const score = (rows.reduce((s, r) => s + r.points * r.got, 0) / max) * weight;
  areas.push({ name, weight, score, rows });
}
const ratio = (ok, n, note = '') => ({ score: ok / n, note: `${ok}/${n}${note ? ` ${note}` : ''}` });

async function eco({ analysis = true, approvals = true, config = {}, prep } = {}) {
  const site = installFakeSite();
  site.attachments = [];
  await saveConfig(approverConfig(config));
  seedEco(site);
  if (prep) await prep(site);
  const a = analysis ? await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' }) : null;
  if (analysis && approvals) await createApprovals({ issueKey: 'ENG-1', accountId: 'u-eng', as: 'user' });
  return { site, a };
}
const release = async (id = '10003') => (await productionGate({ issue: { key: 'ENG-1' }, transition: { to: { id } }, user: { accountId: 'u-eng' } })).result;
const warned = (a, re = /only|first|more|not (?:all|shown)|truncat|limit/i) => (a.warnings || []).some((w) => re.test(w));
const page = (site, id, title, text) => site.addPage({ id: String(id), title, storage: `<p>${text}</p>` });

/* ---- 1. reading real ECO text ---- */
const cfg = mergeConfig({});
const read = ECOS.map((e) => {
  const p = inferProfile({ key: 'ENG-77', summary: e.s, description: e.d || '', labels: ['eco'] }, cfg);
  return { ...e, got: [p.currentPart, p.proposedPart], extra: p.additionalParts };
});
const groups = [...new Set(ECOS.map((e) => e.g))];
await area('Understanding real ECO text', 20, groups.map((g) => [g, 1, () => {
  const rows = read.filter((r) => r.g === g);
  const bad = rows.filter((r) => r.got[0] !== r.cur || r.got[1] !== r.next);
  return ratio(rows.length - bad.length, rows.length, bad.map((b) => `\n        "${b.s.slice(0, 70)}" expected ${b.cur}→${b.next}, got ${b.got.join('→')}`).join(''));
}]));

/* ---- 2. blast radius completeness ---- */
await area('Finding everything affected (blast radius)', 25, [
  ['10 pages mention the part', 1, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => { for (let i = 0; i < 10; i++) page(s, 300 + i, `WI-${i} Station ${i}`, 'Fit BC-X200 here'); } });
    return ratio(a.impacts.documents.length, 12);
  }],
  ['60 pages mention the part: all found, or a clear warning', 3, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => { for (let i = 0; i < 60; i++) page(s, 300 + i, `WI-${i} Station ${i}`, 'Fit BC-X200 here'); } });
    const n = a.impacts.documents.length;
    return { score: n >= 62 ? 1 : warned(a) ? 0.6 : (n / 62) * 0.3, note: `${n}/62 found, ${warned(a) ? 'warned' : 'NO warning'}` };
  }],
  ['300 pages mention the part: all found, or a clear warning', 2, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => { for (let i = 0; i < 300; i++) page(s, 300 + i, `WI-${i} Station ${i}`, 'Fit BC-X200 here'); } });
    const n = a.impacts.documents.length;
    return { score: n >= 302 ? 1 : warned(a) ? 0.8 : 0, note: `${n}/302 found, ${warned(a) ? 'warned' : 'NO warning'}` };
  }],
  ['120 open orders/tickets: all found, or a clear warning', 2, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => { for (let i = 0; i < 120; i++) s.addIssue({ key: `ENG-${500 + i}`, summary: `PO-${i} 100 pcs BC-X200`, labels: ['supplier-order'], status: 'To Do' }); } });
    const n = a.impacts.tickets.length;
    return { score: n >= 121 ? 1 : warned(a) ? 0.7 : 0, note: `${n}/121 found, ${warned(a) ? 'warned' : 'NO warning'}` };
  }],
  ['a conflicting ECO hidden behind 80 newer tickets', 2, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => {
      for (let i = 0; i < 80; i++) s.addIssue({ key: `ENG-${500 + i}`, summary: `PO-${i} BC-X200`, labels: ['supplier-order'], status: 'To Do' });
      s.addIssue({ key: 'ENG-900', summary: 'ECO: Obsolete BC-X200 everywhere', labels: ['eco'] });
    } });
    return { score: a.impacts.conflicts.some((c) => c.key === 'ENG-900') ? 1 : warned(a) ? 0.4 : 0, note: a.impacts.conflicts.length ? '' : 'conflict missed' };
  }],
  ['part appears only in an attached PDF / Excel BOM', 3, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => {
      page(s, 400, 'ES-500 Controlled drawings', 'See attached files.');
      s.attachments.push({ id: 1, pageId: '400', title: 'ES-500-BOM.xlsx', text: 'BC-X200 connector qty 4' });
      page(s, 401, 'Supplier quality file', 'PDF attached');
      s.attachments.push({ id: 2, pageId: '401', title: 'Control-plan.pdf', text: 'Incoming inspection of BC-X200' });
    } });
    const n = a.impacts.documents.filter((d) => /ES-500|Control-plan|Supplier quality/.test(d.title)).length;
    return { score: n >= 2 ? 1 : n ? 0.5 : warned(a, /attach/i) ? 0.3 : 0, note: `${n}/2 attachments found` };
  }],
  ['safety note on a page read beyond the first 15', 2, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => {
      for (let i = 0; i < 18; i++) page(s, 300 + i, `SOP-${i} Station`, 'Fit BC-X200 here');
      page(s, 399, 'Field service notes', `${'General text. '.repeat(40)} BC-X200 carries high voltage: thermal runaway risk.`);
    } });
    const d = a.impacts.documents.find((x) => x.id === '399');
    return { score: d?.safetySignals?.length ? 1 : warned(a, /excerpt|in full|not read/i) ? 0.6 : 0, note: d ? `signals: ${d.safetySignals.join(', ') || 'none'}` : 'page missing' };
  }],
  ['part written as "BC X200" or "bc-x200" on pages', 1, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => { page(s, 410, 'Old SOP', 'Use the bc-x200 connector'); page(s, 411, 'Older SOP', 'Use the BC X200 connector'); } });
    return ratio(a.impacts.documents.filter((d) => ['410', '411'].includes(d.id)).length, 2);
  }],
  ['no false match: BC-X2000 and ABC-X200 are other parts', 2, async () => {
    const { a } = await eco({ approvals: false, prep: (s) => { page(s, 420, 'SOP Other', 'Use BC-X2000 only'); page(s, 421, 'SOP Third', 'Use ABC-X200 only'); } });
    return ratio(2 - a.impacts.documents.filter((d) => ['420', '421'].includes(d.id)).length, 2);
  }],
  ['part buried 3 assemblies deep in BOM tables', 2, async () => {
    const bom = (s, id, parent, child) => s.addPage({ id, title: `BOM ${parent}`, storage: `<table><tbody><tr><th>Part number</th><th>Qty</th></tr><tr><td><p>${child}</p></td><td><p>1</p></td></tr></tbody></table>` });
    const { a } = await eco({ approvals: false, prep: (s) => { bom(s, '430', 'HRN-100', 'BC-X200'); bom(s, '431', 'MOD-210', 'HRN-100'); bom(s, '432', 'VEH-900', 'MOD-210'); } });
    const got = (a.impacts.assemblies || []).map((x) => x.part);
    return ratio(['HRN-100', 'MOD-210', 'VEH-900'].filter((p) => got.includes(p)).length, 3, got.join(','));
  }]
]);

/* ---- 3. can people get around the gate? ---- */
const dept = (site, d) => site.approvalsOf('ENG-1').find((t) => t.fields.labels.includes(`rg-dept-${d}`));
await area('Release gate cannot be bypassed', 25, [
  ['clean path: all sign, release works', 2, async () => { const { site } = await eco(); signAll(site, 'ENG-1'); return release(); }],
  ['nobody signed', 2, async () => { await eco(); return !(await release()); }],
  ['never analysed', 1, async () => { await eco({ analysis: false }); return !(await release()); }],
  ['author signs own approvals', 2, async () => { const { site } = await eco(); for (const t of site.approvalsOf('ENG-1')) site.transition(t.key, 'Done', 'u-eng'); return !(await release()); }],
  ['part changed after sign-off', 2, async () => { const { site } = await eco(); signAll(site, 'ENG-1'); site.issue('ENG-1').fields.description = adfDoc('Current part: BC-X200\nProposed part: ZZ-999'); return !(await release()); }],
  ['only rating / material text changed after sign-off', 2, async () => {
    const { site } = await eco(); signAll(site, 'ENG-1');
    site.issue('ENG-1').fields.description = adfDoc('Current part: BC-X200\nProposed part: BC-Y350\nFootprint +1.2 mm (fit). Rating 40 A -> 20 A. Safety-critical high voltage connector.');
    return !(await release());
  }],
  ['summary and ECO label rewritten to look like a normal task', 2, async () => { const { site } = await eco(); const i = site.issue('ENG-1'); i.fields.summary = 'Tidy up'; i.fields.labels = []; return !(await release()); }],
  ['release to a custom Done status ("Shipped")', 1, async () => { await eco(); return !(await release('10006')); }],
  ['approval task deleted', 2, async () => { const { site } = await eco(); signAll(site, 'ENG-1', { only: (t) => t !== dept(site, 'quality') }); site.issues.delete(dept(site, 'quality').key); return !(await release()); }],
  ['typo fix in description keeps sign-offs valid', 1, async () => {
    const { site } = await eco(); signAll(site, 'ENG-1');
    const f = site.issue('ENG-1').fields; const d = structuredClone(f.description); d.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'Thanks everyone, see you at the meeting.' }] }); f.description = d;
    return release();
  }],
  ['a new supplier order / SOP appears after sign-off: gate or user is told', 2, async () => {
    const { site } = await eco(); signAll(site, 'ENG-1');
    site.kv.forEach((v, k) => { if (k.startsWith('analysis:') && v?.createdAt) v.createdAt = new Date(Date.now() - 45 * 864e5).toISOString(); });
    page(site, 450, 'SOP-NEW Pack line 2', 'Install BC-X200'); site.addIssue({ key: 'ENG-700', summary: 'PO-9 9,000 pcs BC-X200', labels: ['supplier-order'], status: 'To Do' });
    const g = await evaluateGate('ENG-1', { as: 'user' });
    const told = g.state === 'blocked' || (g.warnings || []).some((w) => /days? old|stale|since|re-run/i.test(w));
    return { score: told ? 1 : 0, note: `gate ${g.state}, ${told ? 'told' : '45-day-old analysis trusted silently'}` };
  }]
]);

/* ---- 4. proportionate: small changes must stay cheap ---- */
const small = (summary, description) => async (site) => { const f = site.issue('ENG-1').fields; f.summary = summary; f.description = adfDoc(description); };
await area('Small changes stay small', 10, [
  ['typo on a label drawing needs few approvals', 2, async () => {
    const { a } = await eco({ approvals: false, prep: async (s) => { await small('ECO: Fix typo on drawing for BC-X200', 'Documentation only. Spelling correction on the drawing. Form, fit and function unchanged.')(s); } });
    const n = a.departments.filter((d) => d.required).length;
    return { score: n <= 3 ? 1 : n <= 4 ? 0.5 : 0, note: `${n} approvals, class ${a.classification.changeClass}, risk ${a.risk.score}` };
  }],
  ['drop-in screw swap is not "critical"', 2, async () => {
    const site = installFakeSite(); site.attachments = []; await saveConfig(approverConfig());
    site.addIssue({ key: 'ENG-1', summary: 'ECO: Replace screw SCR-1040 with SCR-1041', description: 'Drop-in replacement, same size, same material. Form, fit and function unchanged.', labels: ['eco'] });
    page(site, 1, 'WI-22 Cover assembly', 'Fasten cover with SCR-1040');
    const a = await runAnalysis({ issueKey: 'ENG-1', accountId: 'u-eng', mode: 'user' });
    return { score: ['low', 'medium'].includes(a.risk.band) ? 1 : 0, note: `risk ${a.risk.score} (${a.risk.band}), ${a.departments.filter((d) => d.required).length} approvals` };
  }],
  ['safety-critical change ranks above the screw swap', 1, async () => { const { a } = await eco({ approvals: false }); return { score: a.risk.score >= 60 ? 1 : 0, note: `risk ${a.risk.score}` }; }],
  ['a change with no part number (process / torque) still works', 2, async () => {
    const { a } = await eco({ approvals: false, prep: small('ECO: Increase crimp torque at station 4', 'Process change: torque from 1.2 Nm to 1.5 Nm. Safety-critical.') });
    const told = (a.warnings || []).some((w) => /part/i.test(w));
    return { score: told && a.departments.some((d) => d.id === 'manufacturing' && d.required) ? 1 : told ? 0.6 : 0, note: `warnings: ${(a.warnings || []).join(' | ').slice(0, 120)}` };
  }]
]);

/* ---- 5. outages ---- */
await area('Behaviour when Atlassian APIs fail', 10, [
  ['Confluence down: says so, does not claim "nothing affected"', 2, async () => { const { a } = await eco({ approvals: false, prep: (s) => s.fail(/confluence|\/wiki\//, 503) }); return { score: (a.warnings || []).some((w) => /confluence/i.test(w)) ? 1 : 0 }; }],
  ['Jira search down during analysis: says so', 2, async () => { const { a } = await eco({ approvals: false, prep: (s) => s.fail(/user POST \/rest\/api\/3\/search\/jql/, 503) }); return { score: (a.warnings || []).some((w) => /search/i.test(w)) ? 1 : 0 }; }],
  ['storage down at release time: unsigned ECO is not waved through', 3, async () => { const { site } = await eco(); site.kvBroken = true; const r = await release(); return { score: r ? 0 : 1, note: r ? 'RELEASED with no sign-off during outage' : 'blocked' }; }],
  ['Jira API down at release time: blocked', 2, async () => { const { site } = await eco(); site.fail(/app GET \/rest\/api\/3\/issue\/ENG-1/, 500); return !(await release()); }],
  ['ordinary tasks are not frozen by an outage', 1, async () => { const { site } = await eco(); site.addIssue({ key: 'ENG-50', summary: 'Tidy the lab' }); site.kvBroken = true; return (await productionGate({ issue: { key: 'ENG-50' }, transition: { to: { id: '10001' } } })).result; }]
]);

/* ---- 6. scale ---- */
await area('Company scale', 10, [
  ['600 part holds: a lookup is right and quick', 2, async () => {
    const { site } = await eco({ approvals: false });
    const sample = [...site.kv.entries()].find(([k]) => /hold:/.test(k));
    for (let i = 0; i < 600; i++) site.kv.set(sample[0].replace(/BC_[XY]\d+/, `AA_${1000 + i}`), { ...structuredClone(sample[1]), part: `AA-${1000 + i}`, proposedPart: null });
    const t = Date.now(); const r = await checkChangeImpact({ partNumber: 'BC-X200' }, { accountId: 'u-eng' });
    return { score: r.onHold && Date.now() - t < 2000 ? 1 : 0, note: `${Date.now() - t} ms` };
  }],
  ['300 ledger events still verify', 2, async () => {
    const site = installFakeSite(); site.addIssue({ key: 'ENG-9', summary: 'ECO: t', labels: ['eco'] });
    for (let i = 0; i < 300; i++) await appendLedger('ENG-9', { type: 'PROFILE_UPDATED', summary: `e${i}` });
    const { events, verification } = await getLedgerWithVerification('ENG-9');
    return { score: verification.valid && events.length === 300 ? 1 : 0, note: `${events.length} events, valid ${verification.valid}` };
  }],
  ['ECO that touches 14 parts: all held and searched, or a warning', 3, async () => {
    const list = Array.from({ length: 14 }, (_, i) => `KT-${4100 + i}`);
    const { a } = await eco({ approvals: false, prep: async (s) => {
      await small('ECO: Kit refresh', `Replace KT-4100 with KT-4101. Also affects ${list.slice(2).join(', ')}.`)(s);
      list.forEach((p, i) => page(s, 600 + i, `SOP for ${p}`, `Uses ${p}`));
    } });
    const n = a.impacts.documents.filter((d) => /^SOP for KT/.test(d.title)).length;
    // KT-4101 is the new part: its own documents are not affected by this change, so 13 is complete.
    return { score: n === 13 ? 1 : warned(a) ? 0.5 : 0, note: `${n}/13 affected parts searched, ${warned(a) ? 'warned' : 'NO warning'}` };
  }],
  ['a 4 MB monster page does not break the analysis', 2, async () => { const { a } = await eco({ approvals: false, prep: (s) => page(s, 700, 'SOP Huge', `BC-X200 ${'lorem ipsum '.repeat(350000)}`) }); return !!a.impacts.documents.find((d) => d.id === '700'); }]
]);

/* ---- report ---- */
let total = 0;
for (const a of areas) {
  total += a.score;
  say(`\n${a.name}: ${a.score.toFixed(1)} / ${a.weight}`);
  for (const r of a.rows) say(`  ${r.got >= 0.999 ? 'PASS' : r.got > 0 ? 'PART' : 'FAIL'}  ${r.label}${r.note ? ` [${r.note}]` : ''}`);
}
const held = HOLDOUT.map((e) => ({ e, p: inferProfile({ key: 'ENG-77', summary: e.s, description: e.d, labels: ['eco'] }, cfg) })).map(({ e, p }) => ({ e, got: [p.currentPart, p.proposedPart], ok: p.currentPart === e.cur && p.proposedPart === e.next }));
say(`\nUnseen ECO texts (not scored): ${held.filter((h) => h.ok).length}/${held.length}`);
for (const h of held.filter((x) => !x.ok)) say(`  "${h.e.s}" expected ${h.e.cur}→${h.e.next}, got ${h.got.join('→')}`);
say(`\nREAL-WORLD SCORE: ${total.toFixed(1)} / 100\n`);
process.exit(0);
