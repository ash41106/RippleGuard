/**
 * Schedule impact estimate: approvals in parallel, then document revision, requalification and validation on the critical path.
 */
import { normalizeImpacts, processDocs } from './impacts.js';
import { arr, obj, plural, str } from './util.js';

/**
 * Estimate the delay an ECO adds before production can use the new configuration.
 * Critical path = longest required approval (approvals run in parallel) + SOP/WI revision (1 day each, max 5)
 * + supplier requalification (PPAP 10 days, else FAI 7 days) + regulatory validation (10 days)
 * + conflict resolution with other open ECOs (2 days each, max 6; extension).
 * @param {object} classification result of classifyChange
 * @param {Array} departments result of determineDepartments
 * @param {object} impacts Impacts
 * @returns {{days:number, criticalPath:Array<{step:string,days:number}>, parallel:Array<{step:string,days:number}>}}
 */
export function estimateDelay(classification, departments, impacts) {
  const c = obj(classification);
  const im = normalizeImpacts(impacts);
  const requal = arr(c.requalification);
  const required = arr(departments).filter((d) => d && d.required);

  const parallel = required
    .map((d) => ({ step: `${str(d.label) || str(d.id)} approval`, days: Math.max(0, Number(d.leadDays) || 0) }))
    .sort((a, b) => b.days - a.days || (a.step < b.step ? -1 : a.step > b.step ? 1 : 0));

  const criticalPath = [];
  if (parallel.length) {
    const longest = parallel[0];
    criticalPath.push({ step: `Approvals in parallel (longest: ${longest.step})`, days: longest.days });
  }
  if (im.conflicts.length) {
    criticalPath.push({ step: `Resolve ${plural(im.conflicts.length, 'conflicting ECO')} (${im.conflicts.map((x) => x.key).join(', ')})`, days: Math.min(6, im.conflicts.length * 2) });
  }
  const docs = processDocs(im).length;
  if (docs) criticalPath.push({ step: `Revise and release ${plural(docs, 'SOP/WI', 'SOPs/WIs')}`, days: Math.min(5, docs) });
  if (requal.includes('PPAP')) criticalPath.push({ step: 'PPAP resubmission and customer approval (incl. dimensional/FAI results)', days: 10 });
  else if (requal.includes('FAI')) criticalPath.push({ step: 'First Article Inspection (AS9102 practice)', days: 7 });
  if (requal.includes('Validation')) criticalPath.push({ step: 'Design validation and regulatory review', days: 10 });

  const days = criticalPath.reduce((s, x) => s + x.days, 0);
  return { days, criticalPath, parallel };
}
