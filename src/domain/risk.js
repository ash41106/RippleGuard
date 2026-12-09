/**
 * Explainable 0-100 risk score. Every point is attributed to a named factor with a human-readable detail.
 */
import { normalizeProfile } from './extract.js';
import { allDocSignals, normalizeImpacts, openSupplierTickets, openTickets, processDocs, ticketQty } from './impacts.js';
import { clamp, cmp, joinList, obj, plural } from './util.js';

/** Risk band thresholds: <25 low, <50 medium, <75 high, else critical. */
export function riskBand(score) {
  const s = Number(score) || 0;
  if (s < 25) return 'low';
  if (s < 50) return 'medium';
  if (s < 75) return 'high';
  return 'critical';
}

const fmt = (n) => Number(n).toLocaleString('en-US');

/**
 * Score the risk of an ECO.
 * @param {object} profile EcoProfile
 * @param {object} classification result of classifyChange
 * @param {object} impacts Impacts
 * @returns {{score:number, band:'low'|'medium'|'high'|'critical', factors:Array<{id:string,label:string,points:number,detail:string}>}}
 */
export function scoreRisk(profile, classification, impacts) {
  const p = normalizeProfile(profile);
  const c = obj(classification);
  const im = normalizeImpacts(impacts);
  const factors = [];
  const add = (id, label, points, detail) => {
    const pts = Math.round(points);
    if (pts > 0) factors.push({ id, label, points: pts, detail });
  };

  if (c.changeClass === 'I') add('class-i', 'Class I (major) change', 15, 'Affects form, fit, function, interchangeability or safety; requires full change board review.');
  if (p.fff.form) add('fff-form', 'Form affected', 6, 'Physical envelope or appearance changes; drawings and packaging may need revision.');
  if (p.fff.fit) add('fff-fit', 'Fit affected', 8, 'Interface or footprint differs; mating parts, fixtures and harnesses may not accept the new part.');
  if (p.fff.function) add('fff-function', 'Function affected', 10, 'Performance or rating changes; verification testing is needed.');
  if (p.interchangeable === false) add('non-interchangeable', 'Not interchangeable', 10, `${p.proposedPart || 'The new part'} cannot replace ${p.currentPart || 'the current part'} in existing builds; stock disposition and cut-in control are required.`);
  else if (p.interchangeable === null && (p.currentPart || p.proposedPart) && p.changeType !== 'documentation') add('interchangeability-unknown', 'Interchangeability not assessed', 3, 'Interchangeability has not been confirmed.');
  if (p.safetyCritical) add('safety-critical', 'Safety-critical item', 15, 'The part is flagged safety-critical; a failure could harm people.');

  const signals = allDocSignals(im);
  if (signals.length) add('safety-signals', 'Safety signals in affected documents', Math.min(12, signals.length * 3), `Found: ${joinList(signals)}.`);

  const proc = processDocs(im);
  if (proc.length) {
    const pts = Math.min(12, 12 * (1 - Math.pow(0.75, proc.length)));
    add('sop-wi', 'SOPs / work instructions affected', Math.max(1, pts), `${plural(proc.length, 'SOP/WI', 'SOPs/WIs')} must be revised and operators retrained (diminishing weight per document).`);
  }
  const boms = im.documents.filter((d) => d.docKind === 'bom');
  if (boms.length) add('bom', 'BOM documents affected', Math.min(8, boms.length * 4), `${plural(boms.length, 'bill of materials', 'bills of materials')} ${boms.length === 1 ? 'references' : 'reference'} the part: ${boms.map((d) => d.title).slice(0, 3).join('; ')}.`);
  const otherDocs = im.documents.filter((d) => d.depth === 1 && ['test-procedure', 'spec', 'drawing'].includes(d.docKind));
  if (otherDocs.length) add('controlled-docs', 'Specs, drawings and test procedures affected', Math.min(6, otherDocs.length * 2), `${plural(otherDocs.length, 'document')}: ${otherDocs.map((d) => d.title).slice(0, 3).join('; ')}.`);

  const sup = openSupplierTickets(im);
  if (sup.length) {
    const details = sup.map((t) => {
      const q = ticketQty(t);
      return q ? `${t.key} (qty ${fmt(q)})` : t.key;
    });
    const totalQty = sup.reduce((s, t) => s + (ticketQty(t) || 0), 0);
    add('supplier-orders', 'Open supplier orders', Math.min(12, sup.length * 5 + (totalQty >= 1000 ? 2 : 0)), `${plural(sup.length, 'open order')} for the affected part: ${details.join(', ')}${totalQty ? `; ${fmt(totalQty)} units at risk` : ''}.`);
  }
  const otherOpen = openTickets(im).filter((t) => t.kind !== 'supplier-order');
  if (otherOpen.length) add('open-tickets', 'Open requests and work items', Math.min(6, otherOpen.length * 2), `${plural(otherOpen.length, 'open ticket')}: ${otherOpen.map((t) => t.key).slice(0, 5).join(', ')}.`);

  if (im.conflicts.length) {
    add('conflicts', 'Conflicting open ECOs', Math.min(25, im.conflicts.length * 15), `${im.conflicts.map((x) => `${x.key}${x.sharedParts.length ? ` (shares ${x.sharedParts.join(', ')})` : ''}`).join('; ')} ${im.conflicts.length === 1 ? 'is' : 'are'} also changing the same part; the changes may collide.`);
  }

  if (p.regulated) {
    const fw = p.regulatoryFrameworks.filter((f) => f !== 'ISO9001');
    add('regulated', 'Regulated product', Math.min(12, 8 + fw.length * 2), `Frameworks: ${fw.length ? fw.join(', ') : 'regulated product'}; change evidence is subject to audit.`);
  }

  const field = p.inventory.filter((x) => x.location === 'field').reduce((s, x) => s + x.qty, 0);
  if (p.effectivity.type === 'immediate') {
    if (field > 0) add('immediate-field', 'Immediate effectivity with field population', 12, `${fmt(field)} units in the field; immediate effectivity implies retrofit or recall assessment.`);
    else add('immediate', 'Immediate effectivity', 4, 'No phase-in window; stock and WIP must be dispositioned at once.');
  }

  if (im.assemblies.length) {
    add('where-used', 'Used in higher assemblies', Math.min(10, 4 + im.assemblies.length * 2), `The part is built into ${joinList(im.assemblies.slice(0, 5).map((a) => a.part))}${im.assemblies.length > 5 ? ` and ${im.assemblies.length - 5} more` : ''}.`);
  }

  const depth2 = im.documents.filter((d) => d.depth === 2);
  if (depth2.length) add('ripple-depth-2', 'Second-order ripple', Math.min(6, depth2.length * 2), `${plural(depth2.length, 'linked document')} reached through references (depth 2).`);

  factors.sort((a, b) => b.points - a.points || cmp(a.id, b.id));
  const raw = factors.reduce((s, f) => s + f.points, 0);
  const score = clamp(Math.round(raw), 0, 100);
  return { score, band: riskBand(score), factors };
}
