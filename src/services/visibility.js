/**
 * Viewer visibility (fail closed). A stored analysis was gathered with the permissions of whoever ran it, so before
 * showing or publishing it we re-check, as the current user, what that user may see. Anything that can't be
 * verified counts as hidden. See docs/ARCHITECTURE.md section 6c.
 */
import { buildGraph, templateNarrative } from '../domain/index.js';
import * as jira from './jira.js';
import * as confluence from './confluence.js';
import { logError } from './http.js';
import { reachableAssemblies } from './bomService.js';
import { chunk, unique } from './util.js';

const HIDDEN = 'a restricted item';

/** Keys of the issues the caller can see. Missing, unknown and errors all count as hidden. */
export async function visibleIssueKeys(as, keys) {
  const list = unique((keys || []).filter(Boolean));
  if (!list.length) return new Set();
  try {
    const { issues } = await jira.bulkFetchIssues(as, list, ['summary'], { timeoutMs: 6000 });
    return new Set(issues.map((i) => i.key));
  } catch (err) {
    logError('visibility.issues', err, { count: list.length });
    return new Set();
  }
}

/** Ids of the Confluence pages the caller can see. A failing chunk is hidden. */
export async function visiblePageIds(as, ids) {
  const list = unique((ids || []).map(String).filter((x) => /^\d+$/.test(x)));
  const seen = new Set();
  for (const part of chunk(list, 25)) {
    try {
      const hits = await confluence.searchPages(as, `id in (${part.join(',')})`, { limit: 25, timeoutMs: 6000 });
      for (const h of hits) seen.add(String(h.id));
    } catch (err) {
      logError('visibility.pages', err, { count: part.length });
    }
  }
  return seen;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function scrub(value, patterns) {
  if (typeof value === 'string') return patterns.reduce((s, re) => s.replace(re, HIDDEN), value);
  if (Array.isArray(value)) return value.map((v) => scrub(v, patterns));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, patterns)]));
  return value;
}

/** Keep approvers, and owners/assignees of items the viewer can see, with only the roles the viewer can justify. */
function visiblePeople(people, docs, tickets) {
  const docOwners = new Set(docs.map((d) => d.ownerAccountId).filter(Boolean));
  const assignees = new Set(tickets.map((t) => t.assigneeAccountId).filter(Boolean));
  const out = [];
  for (const p of people || []) {
    const roles = (p.roles || []).filter((r) => String(r).startsWith('approver:') || (r === 'doc-owner' && docOwners.has(p.accountId)) || (/ticket-assignee$/.test(String(r)) && assignees.has(p.accountId)));
    if (roles.length) out.push({ ...p, roles });
  }
  return out;
}

/**
 * @returns {Promise<{ analysis: object|null, restricted: {documents:number,tickets:number,conflicts:number}|null }>}
 */
export async function redactAnalysisForViewer(analysis, { as = 'user' } = {}) {
  if (!analysis) return { analysis: null, restricted: null };
  const impacts = analysis.impacts || {};
  const docs = impacts.documents || [];
  const tickets = impacts.tickets || [];
  const conflicts = impacts.conflicts || [];
  const assemblies = impacts.assemblies || [];
  const pageIds = unique([...docs.map((d) => d.id), ...assemblies.map((a) => a.pageId)].filter(Boolean).map(String));
  const [pages, issues] = await Promise.all([
    pageIds.length ? visiblePageIds(as, pageIds) : new Set(),
    tickets.length + conflicts.length ? visibleIssueKeys(as, [...tickets, ...conflicts].map((x) => x.key)) : new Set()
  ]);
  const hiddenDocs = docs.filter((d) => !pages.has(String(d.id)));
  const hiddenTickets = tickets.filter((t) => !issues.has(t.key));
  const hiddenConflicts = conflicts.filter((c) => !issues.has(c.key));
  const shownAssemblies = reachableAssemblies(assemblies, analysis.parts?.all, (id) => pages.has(id));
  const stillNamed = new Set([...shownAssemblies.map((a) => a.part), ...(analysis.parts?.all || [])]);
  const hiddenAssemblies = assemblies.map((a) => a.part).filter((p) => !stillNamed.has(p));
  const copy = structuredClone(analysis);
  if (!hiddenDocs.length && !hiddenTickets.length && !hiddenConflicts.length && !hiddenAssemblies.length) {
    copy.restricted = null;
    return { analysis: copy, restricted: null };
  }
  const restricted = { documents: hiddenDocs.length, tickets: hiddenTickets.length, conflicts: hiddenConflicts.length };
  const secrets = unique([
    ...hiddenDocs.map((d) => d.title),
    ...hiddenTickets.flatMap((t) => [t.key, t.summary]),
    ...hiddenConflicts.flatMap((c) => [c.key, c.summary]),
    ...hiddenAssemblies
  ]).filter((s) => typeof s === 'string' && s.length >= 3);
  const patterns = secrets.sort((a, b) => b.length - a.length).map((s) => new RegExp(escapeRe(s), 'gi'));

  copy.impacts = {
    ...impacts,
    documents: docs.filter((d) => pages.has(String(d.id))),
    tickets: tickets.filter((t) => issues.has(t.key)),
    conflicts: conflicts.filter((c) => issues.has(c.key)),
    assemblies: shownAssemblies,
    people: visiblePeople(impacts.people, docs.filter((d) => pages.has(String(d.id))), tickets.filter((t) => issues.has(t.key)))
  };
  patterns.push(/(a restricted item)\s*\((?:qty|quantity)[^)]*\)/gi);
  for (const k of ['risk', 'departments', 'classification', 'delay', 'disposition', 'compliance', 'warnings', 'evidence', 'summary', 'notes', 'checks', 'recommendations']) copy[k] = scrub(copy[k], patterns);
  // Aggregates over hidden orders (totals, workloads) would leak what the titles don't.
  if (hiddenTickets.length || hiddenConflicts.length) {
    const QTY = ';?[ ]*(?:and[ ]+)?[0-9][0-9,.]*[ ]*(?:units?|pcs|pieces)(?:[ ]+(?:at[ ]+risk|in[ ]+open[ ]+orders?))?';
    const drop = (v) => (typeof v === 'string' ? v.replace(new RegExp(QTY, 'gi'), '') : Array.isArray(v) ? v.map(drop) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, drop(x)])) : v);
    for (const k of ['risk', 'delay', 'disposition', 'compliance', 'warnings', 'evidence']) copy[k] = drop(copy[k]);
    for (const person of copy.impacts.people) delete person.openWorkload;
  }
  copy.restricted = restricted;
  try {
    copy.graph = buildGraph(copy);
  } catch (err) {
    logError('visibility.graph', err);
    copy.graph = { nodes: [], edges: [] };
  }
  try {
    copy.narrative = `${templateNarrative(copy)} Note: ${restricted.documents + restricted.tickets + restricted.conflicts} related item(s) are restricted for you and are not described here.`;
  } catch {
    copy.narrative = '';
  }
  copy.narrativeSource = 'template';
  return { analysis: copy, restricted };
}
