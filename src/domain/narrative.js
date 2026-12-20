/**
 * Narrative: a deterministic template (always available) and the prompt builder for Forge LLM.
 */
import { normalizeProfile } from './extract.js';
import { allDocSignals, normalizeImpacts, openSupplierTickets, openTickets, processDocs } from './impacts.js';
import { arr, joinList, obj, plural, str } from './util.js';

const FFF_NAMES = { form: 'form', fit: 'fit', function: 'function' };

function changeClause(p, key) {
  const subject = key || 'This change';
  const where = p.productLine ? ` on the ${p.productLine}` : '';
  if (p.currentPart && p.proposedPart) return `${subject} replaces ${p.currentPart} with ${p.proposedPart}${where}`;
  if (p.currentPart) return `${subject} changes ${p.currentPart}${where}`;
  if (p.proposedPart) return `${subject} introduces ${p.proposedPart}${where}`;
  return `${subject} is a ${p.changeType} change${where}`;
}

function classDrivers(p) {
  const d = [];
  const fff = Object.keys(FFF_NAMES).filter((k) => p.fff[k]);
  if (fff.length) d.push(`${joinList(fff)} ${fff.length === 1 ? 'is' : 'are'} affected`);
  if (p.interchangeable === false) d.push('the parts are not interchangeable');
  if (p.safetyCritical) d.push('the item is safety-critical');
  if (p.regulated && p.fff.function) d.push('the product is regulated');
  return d;
}

/**
 * Deterministic 3-6 sentence engineering summary of an analysis. Used when the LLM is disabled or fails.
 * @param {object} analysis Analysis-like object
 * @returns {string}
 */
export function templateNarrative(analysis) {
  const a = obj(analysis);
  const p = normalizeProfile(a.profile);
  const im = normalizeImpacts(a.impacts);
  const c = obj(a.classification);
  const risk = obj(a.risk);
  const delay = obj(a.delay);
  const disp = obj(a.disposition);
  const key = str(a.ecoKey) || p.ecoKey;
  const sentences = [];

  // 1. what + class
  const drivers = classDrivers(p);
  if (c.changeClass === 'I') {
    sentences.push(`${changeClause(p, key)} and is classified Class I (major)${drivers.length ? ` because ${joinList(drivers)}` : ''}.`);
  } else if (c.changeClass === 'II') {
    sentences.push(`${changeClause(p, key)} and is classified Class II (minor): form, fit and function are unaffected.`);
  } else {
    sentences.push(`${changeClause(p, key)}.`);
  }

  // 2. blast radius
  const proc = processDocs(im).length;
  const boms = im.documents.filter((d) => d.docKind === 'bom').length;
  const sup = openSupplierTickets(im);
  const otherOpen = openTickets(im).filter((t) => t.kind !== 'supplier-order');
  const signals = allDocSignals(im);
  if (im.documents.length || sup.length || otherOpen.length) {
    const docBits = [];
    if (proc) docBits.push(plural(proc, 'SOP/work instruction', 'SOPs/work instructions'));
    if (boms) docBits.push(plural(boms, 'BOM'));
    const what = [];
    if (im.documents.length) what.push(`${plural(im.documents.length, 'controlled document')}${docBits.length ? ` (${joinList(docBits)})` : ''}`);
    if (sup.length) what.push(`${plural(sup.length, 'open supplier order')} (${sup.map((t) => t.key).join(', ')})`);
    if (otherOpen.length) what.push(plural(otherOpen.length, 'other open ticket'));
    sentences.push(`The blast radius covers ${joinList(what)}${signals.length ? `, with safety signals for ${joinList(signals.slice(0, 4))}` : ''}.`);
  } else {
    sentences.push('No affected documents or open tickets were found.');
  }

  // 3. risk
  if (Number.isFinite(Number(risk.score)) && risk.band) {
    const lcFirst = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
    const top = arr(risk.factors).slice(0, 3).map((f) => lcFirst(str(f.label))).filter(Boolean);
    sentences.push(`Risk scores ${Number(risk.score)}/100 (${risk.band})${top.length ? `, driven mainly by ${joinList(top)}` : ''}.`);
  }

  // 4. approvals + delay
  const req = arr(a.departments).filter((d) => d && d.required).map((d) => str(d.label) || str(d.id));
  if (req.length || Number(delay.days) > 0) {
    let s = req.length ? `Sign-off is required from ${joinList(req)}` : 'No department sign-off was identified';
    const reqs = arr(c.requalification);
    if (reqs.length) s += `, with ${joinList(reqs)} before release`;
    if (Number(delay.days) > 0) s += `; the estimated schedule impact is ${plural(Number(delay.days), 'working day')}`;
    sentences.push(`${s}.`);
  }

  // 5. conflicts
  if (im.conflicts.length) {
    sentences.push(`${joinList(im.conflicts.map((x) => x.key))} ${im.conflicts.length === 1 ? 'is' : 'are'} also changing ${joinList([...new Set(im.conflicts.flatMap((x) => x.sharedParts))]) || 'the same part'}; resolve the conflict before release.`);
  }

  // 6. disposition (only if room)
  const eff = obj(disp.effectivity);
  if (sentences.length < 6 && str(eff.advice)) {
    sentences.push(str(eff.advice).split(/(?<=\.)\s/)[0]);
  }
  return sentences.slice(0, 6).join(' ');
}

/** Compact, LLM-friendly fact sheet (only facts RippleGuard computed). */
export function narrativeFacts(analysis) {
  const a = obj(analysis);
  const p = normalizeProfile(a.profile);
  const im = normalizeImpacts(a.impacts);
  const c = obj(a.classification);
  const risk = obj(a.risk);
  const delay = obj(a.delay);
  const disp = obj(a.disposition);
  return {
    eco: str(a.ecoKey) || p.ecoKey,
    title: p.title,
    productLine: p.productLine,
    currentPart: p.currentPart,
    proposedPart: p.proposedPart,
    changeType: p.changeType,
    fff: p.fff,
    interchangeable: p.interchangeable,
    safetyCritical: p.safetyCritical,
    frameworks: p.regulatoryFrameworks,
    changeClass: c.changeClass || null,
    requalification: arr(c.requalification),
    risk: { score: Number(risk.score) || 0, band: risk.band || null, topFactors: arr(risk.factors).slice(0, 4).map((f) => ({ label: f.label, points: f.points })) },
    documents: im.documents.slice(0, 12).map((d) => ({ title: d.title, kind: d.docKind, safetySignals: d.safetySignals })),
    openTickets: openTickets(im).slice(0, 8).map((t) => ({ key: t.key, kind: t.kind, summary: t.summary })),
    conflicts: im.conflicts.map((x) => ({ key: x.key, sharedParts: x.sharedParts })),
    approvals: arr(a.departments).filter((d) => d && d.required).map((d) => ({ department: d.label, approver: d.approver ? d.approver.displayName : null })),
    delayDays: Number(delay.days) || 0,
    effectivity: obj(disp.effectivity).type || p.effectivity.type,
    effectivityAdvice: str(obj(disp.effectivity).advice) || null,
    disposition: arr(disp.items).filter((x) => Number(x.qty) > 0).map((x) => ({ location: x.location, qty: x.qty, recommendation: x.recommendation })),
  };
}

/**
 * Messages for `@forge/llm` chat: a system prompt with strict grounding rules and a user message with compact JSON facts.
 * @param {object} analysis
 * @returns {Array<{role:'system'|'user', content:string}>}
 */
export function buildNarrativeMessages(analysis) {
  const system = [
    'You are RippleGuard, an engineering change analyst for hardware manufacturing.',
    'Write a briefing for the change control board about one Engineering Change Order.',
    'Rules:',
    '- At most 120 words, 3 to 6 sentences, plain prose, no headings, no bullet points, no markdown.',
    '- Use only the facts in the JSON. Do not invent part numbers, documents, people, quantities, dates, standards or numbers.',
    '- Do not say that a standard or regulation requires something unless the facts say exactly that.',
    '- If a fact is missing or null, leave it out; never guess.',
    '- Cover, in order: what changes and its class, the blast radius, the risk score and its main drivers, required sign-offs and schedule impact, conflicts, and the disposition.',
    '- Only entries in "conflicts" are conflicting ECOs. Open supplier orders and other tickets are not conflicts.',
    '- Never say an effectivity "applies" or is "used" when effectivityAdvice says it is not appropriate; say the declared effectivity is not appropriate and name what the advice recommends.',
    '- Mention disposition only for locations listed in "disposition"; if it is empty, say stock quantities still need to be recorded.',
    '- Use precise engineering language (form/fit/function, interchangeability, effectivity, disposition).',
  ].join('\n');
  const user = `FACTS (JSON):\n${JSON.stringify(narrativeFacts(analysis))}\n\nWrite the briefing now.`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
