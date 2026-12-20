/**
 * Required approving departments, reasons, and approver selection.
 */
import { DEFAULT_CONFIG, DEPARTMENT_IDS, mergeConfig } from './config.js';
import { normalizeProfile } from './extract.js';
import { allDocSignals, normalizeImpacts, openSupplierTickets, processDocs } from './impacts.js';
import { arr, cmp, isPlainObject, joinList, obj, plural, str } from './util.js';

function workloadOf(accountId, approver, people) {
  const own = Number(approver?.openWorkload);
  if (Number.isFinite(own)) return own;
  const p = people.find((x) => x.accountId === accountId && Number.isFinite(Number(x.openWorkload)));
  return p ? Number(p.openWorkload) : 0;
}

/** Pick the candidate with the lowest open workload; ties keep input order. */
function lowestWorkload(candidates, people) {
  let best = null;
  let bestLoad = Infinity;
  for (const c of candidates) {
    if (!c || !str(c.accountId)) continue;
    const load = workloadOf(c.accountId, c, people);
    if (load < bestLoad) {
      best = c;
      bestLoad = load;
    }
  }
  return best;
}

function personFor(accountId, fallbackName, people) {
  const p = people.find((x) => x.accountId === accountId);
  return { accountId, displayName: (p && p.displayName) || str(fallbackName) || accountId };
}

/** Most frequent owner among documents (tie: lowest workload, then name). */
function topOwner(docs, people) {
  const counts = new Map();
  for (const d of docs) {
    const id = str(d.ownerAccountId);
    if (!id) continue;
    const e = counts.get(id) || { accountId: id, name: str(d.ownerName), n: 0 };
    e.n++;
    counts.set(id, e);
  }
  const list = [...counts.values()].sort(
    (a, b) => b.n - a.n || workloadOf(a.accountId, null, people) - workloadOf(b.accountId, null, people) || cmp(a.name, b.name) || cmp(a.accountId, b.accountId),
  );
  return list[0] ? personFor(list[0].accountId, list[0].name, people) : null;
}

function selectApprover(deptId, dept, im) {
  const people = im.people;
  // 1. configured approvers, lowest open workload
  const configured = lowestWorkload(arr(dept.approvers), people);
  if (configured) return { ...personFor(configured.accountId, configured.displayName, people), source: 'config' };
  // 2. people whose roles name this department
  const label = str(dept.label).toLowerCase();
  const roleMatches = people.filter((p) =>
    p.roles.some((r) => {
      const rr = r.toLowerCase();
      return rr === deptId.toLowerCase() || rr === `approver:${deptId.toLowerCase()}` || (label && rr === label);
    }),
  );
  const byRole = lowestWorkload(roleMatches, people);
  if (byRole) return { accountId: byRole.accountId, displayName: byRole.displayName, source: 'people-role' };
  // 3. document owners (quality / document control use all docs; manufacturing uses SOP/WI owners)
  if (deptId === 'quality' || deptId === 'documentControl') {
    const o = topOwner(im.documents, people);
    if (o) return { ...o, source: 'document-owner' };
  }
  if (deptId === 'manufacturing') {
    const o = topOwner(processDocs(im), people);
    if (o) return { ...o, source: 'document-owner' };
  }
  // 4. supplier ticket assignee for procurement
  if (deptId === 'procurement') {
    const assignees = openSupplierTickets(im)
      .filter((t) => str(t.assigneeAccountId))
      .map((t) => ({ accountId: str(t.assigneeAccountId), displayName: str(t.assigneeName) }));
    const a = lowestWorkload(assignees, people);
    if (a) return { ...personFor(a.accountId, a.displayName, people), source: 'ticket-assignee' };
  }
  return null;
}

/**
 * Determine which departments must approve the ECO, why, and who should approve for each.
 * Every configured department is returned (required ones first, then in configuration order).
 * Approver order: configured approver with lowest open workload -> person with a matching role ->
 * document owner (quality/documentControl/manufacturing) -> supplier ticket assignee (procurement) -> null.
 * @param {object} profile EcoProfile
 * @param {object} classification result of classifyChange
 * @param {object} impacts Impacts
 * @param {object} [config] Config (merged over defaults if partial)
 * @returns {Array<{id:string,label:string,required:boolean,reason:string,approver:{accountId:string,displayName:string,source:string}|null,leadDays:number}>}
 */
export function determineDepartments(profile, classification, impacts, config, { excludeAccountIds = [], stickyDepartments = [] } = {}) {
  const p = normalizeProfile(profile);
  const c = obj(classification);
  const im = normalizeImpacts(impacts);
  const cfg = isPlainObject(config) && isPlainObject(config.departments) ? config : mergeConfig(config);
  const depts = isPlainObject(cfg.departments) ? cfg.departments : DEFAULT_CONFIG.departments;
  // The ECO author can't sign, so never route to them: the next eligible candidate is chosen instead.
  const excluded = new Set(arr(excludeAccountIds));
  const eligible = (id) => !excluded.has(id);
  const candidates = {
    ...im,
    people: im.people.filter((x) => eligible(x.accountId)),
    documents: im.documents.map((x) => (eligible(x.ownerAccountId) ? x : { ...x, ownerAccountId: null })),
    tickets: im.tickets.map((x) => (eligible(x.assigneeAccountId) ? x : { ...x, assigneeAccountId: null })),
  };
  const classI = c.changeClass === 'I';
  const requal = arr(c.requalification);
  const openSup = openSupplierTickets(im);
  const procDocs = processDocs(im);
  const signals = allDocSignals(im);
  // Correcting a document without touching the part or its process concerns nobody who buys or builds it.
  const paperOnly = p.changeType === 'documentation' && !classI && !p.proposedPart;

  /** @type {Record<string, string|null>} */
  const need = {};

  // Quality: always
  need.quality = `Quality sign-off is mandatory for every ECO (change review and authorisation)${requal.length ? `; owns ${joinList(requal)} evidence` : ''}.`;

  // Design Engineering
  if (['design', 'material', 'software'].includes(p.changeType)) {
    need.engineering = `${p.changeType === 'material' ? 'Material' : p.changeType === 'software' ? 'Firmware/software' : 'Design'} change: design authority must approve the technical solution${p.proposedPart ? ` and release ${p.proposedPart}` : ''}.`;
  } else if (classI) {
    need.engineering = 'Class I change: design authority must confirm form/fit/function assessment.';
  }

  // Procurement
  const procReasons = [];
  if (p.changeType === 'supplier') procReasons.push('supplier/source change');
  if (openSup.length && !paperOnly) procReasons.push(`${plural(openSup.length, 'open supplier order')} (${openSup.map((t) => t.key).join(', ')}) ${openSup.length === 1 ? 'references' : 'reference'} the affected part`);
  if (p.proposedPart) procReasons.push(`new part ${p.proposedPart} must be sourced and qualified`);
  if (procReasons.length) need.procurement = `${capitalise(joinList(procReasons))}.`;

  // Safety
  if (p.safetyCritical || signals.length) {
    const why = [];
    if (p.safetyCritical) why.push('item is flagged safety-critical');
    if (signals.length) why.push(`affected documents carry safety signals (${joinList(signals)})`);
    need.safety = `${capitalise(joinList(why))}.`;
  }

  // Manufacturing Engineering
  if (p.changeType === 'process' || (procDocs.length && !paperOnly)) {
    const why = [];
    if (p.changeType === 'process') why.push('manufacturing process change');
    if (procDocs.length) why.push(`${plural(procDocs.length, 'SOP/work instruction', 'SOPs/work instructions')} must be revised (${procDocs.map((d) => d.title).slice(0, 3).join('; ')}${procDocs.length > 3 ? '; …' : ''})`);
    need.manufacturing = `${capitalise(joinList(why))}.`;
  }

  // Regulatory
  if (p.regulated && classI) {
    const fw = p.regulatoryFrameworks.filter((f) => f !== 'ISO9001');
    need.regulatory = `Regulated product${fw.length ? ` (${fw.join(', ')})` : ''} with a Class I change: assess regulatory impact and notification obligations.`;
  }

  // Document Control
  if (im.documents.length) {
    need.documentControl = `${plural(im.documents.length, 'controlled document')} affected: revisions, version control and distribution must be managed.`;
  }

  // The search sees only what the person running the analysis can see, so it must never be the only source.
  for (const id of arr(cfg.requiredByChangeType?.[p.changeType])) {
    need[id] = need[id] || `Required by your RippleGuard settings for every ${p.changeType} change.`;
  }
  for (const id of arr(stickyDepartments)) {
    need[id] = need[id] || 'An earlier analysis of this same revision required this approval; re-running it cannot remove the requirement.';
  }

  const ids = [...DEPARTMENT_IDS.filter((id) => depts[id]), ...Object.keys(depts).filter((id) => !DEPARTMENT_IDS.includes(id))];
  const out = ids.map((id) => {
    const d = obj(depts[id]);
    const required = typeof need[id] === 'string';
    const lead = Number(d.leadDays);
    return {
      id,
      label: str(d.label) || id,
      required,
      reason: required ? need[id] : 'Not required for this change.',
      approver: required ? selectApprover(id, { ...d, approvers: arr(d.approvers).filter((a) => eligible(a?.accountId)) }, candidates) : null,
      leadDays: Number.isFinite(lead) && lead >= 0 ? lead : 3,
    };
  });
  return [...out.filter((d) => d.required), ...out.filter((d) => !d.required)];
}

function capitalise(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
