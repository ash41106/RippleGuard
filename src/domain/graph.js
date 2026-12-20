/**
 * Blast-radius graph: nodes and edges for the UI's force layout.
 * Colours: green = ECO, gray = part, red = document, yellow = open ticket, blue = approver, purple = conflicting ECO.
 */
import { normalizeProfile } from './extract.js';
import { normalizeImpacts } from './impacts.js';
import { arr, clamp, obj, str, truncate } from './util.js';

const KIND_SEVERITY = { sop: 0.7, 'work-instruction': 0.6, bom: 0.6, 'test-procedure': 0.5, spec: 0.4, drawing: 0.4, other: 0.3 };
const KIND_LABEL = { sop: 'SOP', 'work-instruction': 'Work instruction', bom: 'BOM', 'test-procedure': 'Test procedure', spec: 'Specification', drawing: 'Drawing', other: 'Document' };
const TICKET_SEVERITY = { 'supplier-order': 0.7, 'jsm-request': 0.5, 'work-item': 0.4 };
/** Documents, and tickets, drawn at most. */
const MAX_PER_TYPE = 40;
const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Build the blast-radius graph from an Analysis (or any object with profile/parts/impacts/departments/risk/classification).
 * @param {object} analysisLike
 * @returns {{nodes:Array<{id:string,type:string,label:string,sublabel:string,color:string,url:string|null,severity:number,meta:object}>, edges:Array<{source:string,target:string,label:string}>}}
 */
export function buildGraph(analysisLike) {
  const a = obj(analysisLike);
  const p = normalizeProfile(a.profile);
  // The picture stays readable: the lists in the panel are complete.
  const full = normalizeImpacts(a.impacts);
  const im = { ...full, documents: full.documents.slice(0, MAX_PER_TYPE), tickets: full.tickets.slice(0, MAX_PER_TYPE) };
  const risk = obj(a.risk);
  const cls = obj(a.classification);
  const nodes = [];
  const edges = [];
  const nodeIds = new Set();
  const edgeIds = new Set();
  const addNode = (n) => {
    if (nodeIds.has(n.id)) return false;
    nodeIds.add(n.id);
    nodes.push(n);
    return true;
  };
  const addEdge = (source, target, label) => {
    const k = `${source}\u0000${target}\u0000${label}`;
    if (source === target || edgeIds.has(k) || !nodeIds.has(source) || !nodeIds.has(target)) return;
    edgeIds.add(k);
    edges.push({ source, target, label });
  };

  const ecoKey = str(a.ecoKey) || p.ecoKey || 'SIMULATION';
  const ecoId = `eco:${ecoKey}`;
  addNode({
    id: ecoId,
    type: 'eco',
    label: ecoKey,
    sublabel: truncate(p.title || 'Engineering change', 60),
    color: 'green',
    url: str(a.ecoUrl) || null,
    severity: round2(clamp((Number(risk.score) || 0) / 100, 0, 1)),
    meta: { riskScore: Number(risk.score) || 0, riskBand: risk.band || null, changeClass: cls.changeClass || null, mode: a.mode || null },
  });

  // parts
  const parts = obj(a.parts);
  const current = str(parts.current) || p.currentPart;
  const proposed = str(parts.proposed) || p.proposedPart;
  const allParts = [];
  const pushPart = (x, role) => {
    const v = str(x).trim().toUpperCase();
    if (v && !allParts.some((q) => q.part === v)) allParts.push({ part: v, role });
  };
  pushPart(current, 'current');
  pushPart(proposed, 'proposed');
  for (const x of [...p.additionalParts, ...arr(parts.all)]) pushPart(x, 'additional');
  const partId = (part) => `part:${part}`;
  for (const { part, role } of allParts) {
    addNode({
      id: partId(part),
      type: 'part',
      label: part,
      sublabel: role === 'current' ? 'Current part' : role === 'proposed' ? 'Proposed part' : 'Related part',
      color: 'gray',
      url: null,
      severity: role === 'current' ? 0.6 : role === 'proposed' ? 0.4 : 0.3,
      meta: { role },
    });
    addEdge(ecoId, partId(part), role === 'current' ? 'changes' : role === 'proposed' ? 'introduces' : 'affects');
  }

  // documents
  const docId = (d) => `doc:${d.id || d.title}`;
  for (const d of im.documents) {
    const sev = (KIND_SEVERITY[d.docKind] ?? 0.3) + 0.1 * d.safetySignals.length;
    addNode({
      id: docId(d),
      type: 'document',
      label: truncate(d.title, 60),
      sublabel: [KIND_LABEL[d.docKind], str(d.spaceName) || str(d.spaceKey)].filter(Boolean).join(' · '),
      color: 'red',
      url: str(d.url) || null,
      severity: round2(clamp(d.depth === 2 ? sev * 0.6 : sev, 0, 1)),
      meta: {
        docKind: d.docKind,
        depth: d.depth,
        safetySignals: d.safetySignals,
        spaceKey: str(d.spaceKey) || null,
        ownerName: str(d.ownerName) || null,
        parentId: str(obj(d.meta).parentId || d.parentId) || null,
        source: str(d.source) || null,
      },
    });
  }
  for (const d of im.documents) {
    const id = docId(d);
    const matched = d.matches.map((m) => str(m.part).trim().toUpperCase()).filter((x) => nodeIds.has(partId(x)));
    for (const part of [...new Set(matched)]) addEdge(partId(part), id, 'used in');
    if (matched.length) continue;
    const parentId = str(obj(d.meta).parentId || d.parentId);
    if (parentId && nodeIds.has(`doc:${parentId}`)) addEdge(`doc:${parentId}`, id, 'links to');
    else if (current && nodeIds.has(partId(current.toUpperCase()))) addEdge(partId(current.toUpperCase()), id, d.depth === 2 ? 'referenced by' : 'used in');
    else addEdge(ecoId, id, 'affects');
  }

  // tickets
  for (const t of im.tickets) {
    if (!t.key) continue;
    const open = t.statusCategory !== 'done';
    const id = `ticket:${t.key}`;
    addNode({
      id,
      type: 'ticket',
      label: t.key,
      sublabel: truncate([t.summary, t.status].filter(Boolean).join(' · '), 70),
      color: open ? 'yellow' : 'gray',
      url: str(t.url) || null,
      severity: open ? TICKET_SEVERITY[t.kind] ?? 0.4 : 0.1,
      meta: { kind: t.kind, status: t.status, statusCategory: t.statusCategory, assigneeName: str(t.assigneeName) || null, dueDate: str(t.dueDate) || null },
    });
    addEdge(ecoId, id, t.kind === 'supplier-order' ? 'open order' : t.kind === 'jsm-request' ? 'open request' : 'work item');
  }

  // approvers (required departments)
  for (const d of arr(a.departments)) {
    if (!d || !d.required || !str(d.id)) continue;
    const id = `approver:${d.id}`;
    const ap = obj(d.approver);
    addNode({
      id,
      type: 'approver',
      label: str(ap.displayName) || `${str(d.label) || d.id} (unassigned)`,
      sublabel: str(d.label) || d.id,
      color: 'blue',
      url: null,
      severity: ap.accountId ? 0.3 : 0.5,
      meta: { department: d.id, accountId: str(ap.accountId) || null, leadDays: Number(d.leadDays) || 0, reason: str(d.reason) },
    });
    addEdge(ecoId, id, str(d.label) || d.id);
  }

  // conflicting ECOs
  for (const c of im.conflicts) {
    const id = `conflict:${c.key}`;
    addNode({
      id,
      type: 'conflict',
      label: c.key,
      sublabel: truncate([c.summary, c.status].filter(Boolean).join(' · '), 70),
      color: 'purple',
      url: str(c.url) || null,
      severity: 0.9,
      meta: { status: c.status, sharedParts: c.sharedParts },
    });
    addEdge(ecoId, id, c.sharedParts.length ? `conflicts on ${c.sharedParts.join(', ')}` : 'conflicts');
  }

  return { nodes, edges };
}
