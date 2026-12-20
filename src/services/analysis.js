/**
 * ORCHESTRATOR: gather impacts from Confluence / Jira / JSM / Teamwork Graph, run the deterministic
 * domain, add the (optional) AI narrative, persist the analysis, part holds and ledger event.
 *
 * runAnalysis({ issueKey, accountId, mode: 'user'|'app', cloudId })  -> Analysis (persisted)
 * simulate(input, accountId, { mode, cloudId })                       -> Analysis (mode 'simulation', not persisted)
 */
import {
  classifyDocKind,
  detectSafetySignals,
  inferProfile,
  classifyChange,
  determineDepartments,
  scoreRisk,
  estimateDelay,
  recommendDisposition,
  mapCompliance,
  buildGraph,
  adfToText,
  extractTextSnippets,
  changeRevision,
  statedPartsOf
} from '../domain/index.js';
import { AppError, ErrorCodes, deadline, withTimeout, mapLimit, mapLimitSettled, log, logError } from './http.js';
import * as jira from './jira.js';
import * as confluence from './confluence.js';
import { enrichSafe } from './teamworkGraph.js';
import { generateNarrative, extractIntentWithLlm } from './llm.js';
import { traceAssemblies, reachableAssemblies, bomEdgesOfPage } from './bomService.js';
import { isEco, loadIssue, getProfile, sanitizeProfile, issueDescriptionText } from './ecoProfile.js';
import { visiblePageIds } from './visibility.js';
import { evaluateGate, holdParts as holdPartsOf } from './approvalsService.js';
import { getConfig, getAnalysis, saveAnalysis, upsertHold, updateHoldsForEco, appendLedgerSafe, getLedger, getEcoIndex, updateEcoIndex, kvSet } from './storage.js';
import { findPartSnippets, mentionsPart, pageIdFromUrl, storageToText, phrase, quote, unique, cleanPart, statusCategoryOf, truncate } from './util.js';

const MAX_SEARCH_PARTS = 15;
const MAX_DOCUMENTS = 200;
const MAX_TICKETS = 200;
const MAX_BODY_FETCH = 40;
/** Beyond the first pages, only keep reading while this much of the time budget is left. */
const BODY_RESERVE_MS = 9000;
const DOC_KIND_PRIORITY = { sop: 0, 'work-instruction': 1, bom: 2, 'test-procedure': 3, spec: 4, drawing: 5, other: 6 };
const SUPPLIER_LABEL_RE = /^(supplier|supplier-order|po|purchase|purchasing|procurement|vendor)/i;
const SUPPLIER_SUMMARY_RE = /\bPO[-\s#]?\d+|\bsupplier\b|\bvendor\b|\bpurchase order\b/i;

/* ----------------------------------------------------------------- gather */

/**
 * Gather impacts for a set of parts. Never throws for product outages - they become warnings.
 * @returns {Promise<{ impacts, sources, capabilities, warnings }>}
 */
export async function gatherImpacts(ctx) {
  const { as, mode, accountId, cloudId, config, ecoKey = null, ecoIssueId = null, parts, proposedPart = null, siteUrl, dl } = ctx;
  const warnings = [];
  const capabilities = { confluence: true, jsm: true, teamworkGraph: false };
  const sources = { teamworkGraph: { status: 'skipped', count: 0, detail: '' }, cql: { count: 0 }, jql: { count: 0 }, jsm: { count: 0 } };
  const searchParts = unique(parts).slice(0, MAX_SEARCH_PARTS);
  if (parts.length > MAX_SEARCH_PARTS) warnings.push(`Only the first ${MAX_SEARCH_PARTS} parts were searched.`);

  /* ---- stage 1: CQL, JQL and remote links in parallel ---- */
  /** Searches that failed for a reason that may pass (outage, rate limit, timeout): the gate stays shut until a re-run. */
  const incomplete = [];
  const [cqlRes, jqlRes, linkRes, newPartRes, appRes] = await Promise.allSettled([
    searchDocuments(as, searchParts, dl),
    searchTickets(as, searchParts, ecoKey, dl),
    ecoKey ? withTimeout(jira.getRemoteLinks(as, ecoKey), dl.budget(5000), 'remote links') : Promise.resolve([]),
    proposedPart && !searchParts.includes(proposedPart) ? searchTickets(as, [proposedPart], ecoKey, dl) : Promise.resolve({ issues: [] }),
    mode === 'user' ? pageIdsSeenByApp(searchParts, dl) : Promise.resolve(null)
  ]);

  let hits = [];
  if (cqlRes.status === 'fulfilled') {
    hits = cqlRes.value.hits;
    warnings.push(...cqlRes.value.warnings);
    if (cqlRes.value.unavailable) capabilities.confluence = false;
    if (cqlRes.value.failed) incomplete.push('Confluence');
  } else {
    logError('analysis.cql', cqlRes.reason);
    if (confluence.isUnavailable(cqlRes.reason)) {
      capabilities.confluence = false;
      warnings.push('Confluence is not available on this site, so documents were not searched.');
    } else {
      warnings.push(`Confluence search failed: ${cqlRes.reason?.message || cqlRes.reason}`);
      if (mayPass(cqlRes.reason)) incomplete.push('Confluence');
    }
  }
  sources.cql.count = hits.length;

  let rawTickets = [];
  if (jqlRes.status === 'fulfilled') {
    rawTickets = jqlRes.value.issues;
    if (jqlRes.value.more) warnings.push(`Only the first ${rawTickets.length} open tickets were checked; more mention these parts.`);
  } else {
    logError('analysis.jql', jqlRes.reason);
    warnings.push(`Jira search for open tickets failed: ${jqlRes.reason?.message || jqlRes.reason}`);
    if (mayPass(jqlRes.reason)) incomplete.push('Jira');
  }
  sources.jql.count = rawTickets.length;

  // Remote links to Confluence pages (reliable fallback when search indexing lags)
  const linkedDocs = [];
  if (linkRes.status === 'fulfilled') {
    for (const l of linkRes.value) {
      if (String(l.globalId || '').startsWith('rippleguard-report')) continue;
      const pid = pageIdFromUrl(l.object?.url) || (String(l.globalId || '').match(/pageId=(\d+)/) || [])[1];
      if (pid) linkedDocs.push({ id: pid, title: l.object?.title || null, url: l.object?.url || null });
    }
  } else if (ecoKey) {
    logError('analysis.remoteLinks', linkRes.reason);
  }

  /* ---- stage 2: document details ---- */
  const bomEdges = [];
  let documents = await buildDocuments(as, { hits, linkedDocs, parts: searchParts, capabilities, dl, warnings, bomEdges });

  /* ---- where used: higher assemblies that contain the parts ---- */
  const traced = await traceAssemblies(as, { parts: searchParts, seedEdges: bomEdges, readPageIds: documents.map((d) => d.id), dl, searchConfluence: capabilities.confluence, warnings });
  for (const p of traced.pages) {
    if (documents.some((d) => d.id === p.id)) continue;
    documents.push({
      id: p.id,
      title: p.title,
      url: p.url,
      spaceKey: null,
      spaceName: null,
      spaceId: p.spaceId,
      docKind: 'bom',
      matches: p.matches,
      safetySignals: [],
      ownerAccountId: p.ownerId || p.authorId || null,
      ownerName: null,
      lastModified: p.lastModified,
      version: p.version,
      source: 'bom',
      depth: 2
    });
  }
  let assemblies = traced.assemblies;

  // Pages the app can see but this person can't: say how many, never which.
  let hiddenDocuments = 0;
  if (appRes.status === 'fulfilled' && appRes.value && capabilities.confluence && !incomplete.includes('Confluence')) {
    const known = new Set([...hits, ...documents].map((d) => String(d.id)));
    const unseen = appRes.value.filter((id) => !known.has(id));
    if (unseen.length) {
      const visible = await withTimeout(visiblePageIds('user', unseen), dl.budget(4000), 'hidden pages').catch(() => new Set(unseen));
      hiddenDocuments = unseen.filter((id) => !visible.has(id)).length;
    }
    if (hiddenDocuments) warnings.push(`${hiddenDocuments} document(s) that mention these parts are hidden from you, so an approval they call for (such as Safety) may be missing. Ask someone with access to re-run the analysis.`);
  } else if (appRes.status === 'rejected') logError('analysis.hiddenDocuments', appRes.reason);

  /* ---- tickets & conflicts ---- */
  let { tickets, conflicts } = classifyTickets(rawTickets, { config, ecoKey, parts: searchParts, siteUrl });
  // Another ECO may be changing the new part, e.g. making it obsolete.
  if (newPartRes.status === 'fulfilled') {
    for (const c of classifyTickets(newPartRes.value.issues, { config, ecoKey, parts: [proposedPart], siteUrl }).conflicts) {
      const same = conflicts.find((x) => x.key === c.key);
      if (same) same.sharedParts = unique([...same.sharedParts, ...c.sharedParts]);
      else conflicts.push(c);
    }
  } else {
    logError('analysis.newPart', newPartRes.reason);
    warnings.push(`Other ECOs on the new part ${proposedPart} could not be searched.`);
  }
  sources.jsm.count = tickets.filter((t) => t.kind === 'jsm-request' || t.isServiceDesk).length;

  /* ---- permission filter in app mode ---- */
  if (mode === 'app') {
    ({ documents, tickets, conflicts } = await filterForUser(accountId, { documents, tickets, conflicts }, warnings));
    const allowed = new Set(documents.map((d) => String(d.id)));
    assemblies = reachableAssemblies(assemblies, searchParts, (id) => allowed.has(id));
  }

  /* ---- stage 3: Teamwork Graph + people ---- */
  const approverIds = Object.values(config.departments || {}).flatMap((d) => (d.approvers || []).map((a) => a.accountId)).filter(Boolean);
  const ownerIds = unique(documents.map((d) => d.ownerAccountId).filter(Boolean));
  const [twg, names] = await Promise.all([
    capabilities.confluence || approverIds.length
      ? enrichSafe({
          cloudId,
          pageIds: documents.filter((d) => d.depth === 1).slice(0, 5).map((d) => d.id),
          // always include the initiating user so at least one real graph read happens even before approvers are configured
          accountIds: unique([...approverIds, accountId].filter(Boolean)),
          mode,
          timeoutMs: dl.budget(6000)
        })
      : Promise.resolve({ status: 'skipped', detail: 'nothing to enrich', items: [], documents: [], workload: {} }),
    withTimeout(jira.resolveUserNames(as, ownerIds), dl.budget(5000), 'user names').catch((err) => {
      logError('analysis.userNames', err);
      return {};
    })
  ]);
  sources.teamworkGraph = { status: twg.status, count: twg.items.length, detail: twg.detail };
  capabilities.teamworkGraph = twg.status === 'ok' || twg.status === 'empty';
  if (twg.status === 'error') warnings.push(`Teamwork Graph enrichment unavailable: ${truncate(twg.detail, 160)}`);

  // depth-2 documents discovered via the graph (resolved asUser through REST for title/permission)
  if (twg.documents.length && capabilities.confluence) {
    const known = new Set(documents.map((d) => d.id));
    const fresh = twg.documents.filter((d) => !known.has(d.id)).slice(0, 8);
    const resolved = await mapLimitSettled(fresh, 4, async (d) => {
      if (d.title && d.url) return { ...d };
      const p = await confluence.getPage(as, d.id, { body: false, timeoutMs: dl.budget(4000) });
      return { ...d, title: p.title, url: p.url, version: p.version, lastModified: p.lastModified, spaceId: p.spaceId, ownerAccountId: p.ownerId || p.authorId };
    });
    for (const r of resolved) {
      if (!r.ok) continue;
      const d = r.value;
      documents.push({
        id: d.id,
        title: d.title || `Page ${d.id}`,
        url: d.url || null,
        spaceKey: null,
        spaceName: null,
        spaceId: d.spaceId || null,
        docKind: safeDocKind(d.title || ''),
        matches: [],
        safetySignals: safeSafety(d.title || ''),
        ownerAccountId: d.ownerAccountId || null,
        ownerName: null,
        lastModified: d.lastModified || null,
        version: d.version ?? null,
        source: 'teamwork-graph',
        depth: 2,
        linkedFrom: d.linkedFrom
      });
    }
  }

  // Workload fallback through JQL for configured approvers the graph could not size
  const workload = { ...(twg.workload || {}) };
  const missing = approverIds.filter((id) => workload[id] === undefined).slice(0, 10);
  if (missing.length && dl.remaining() > 3000) {
    // Each count is bounded by the remaining analysis budget (resolvers die at 25 s).
    await mapLimit(missing, 4, async (id) => {
      if (dl.remaining() < 3000) return;
      const n = await jira.countJql(as, `assignee = ${quote(id)} AND statusCategory != Done`, { timeoutMs: dl.budget(3000) });
      if (typeof n === 'number') workload[id] = n;
    });
  }

  for (const d of documents) if (d.ownerAccountId && !d.ownerName) d.ownerName = names[d.ownerAccountId]?.displayName || null;
  const people = buildPeople({ documents, tickets, config, workload });

  return { impacts: { documents, tickets, conflicts, people, assemblies }, sources, capabilities, warnings, incomplete, hiddenDocuments };
}

async function searchDocuments(as, parts, dl) {
  const warnings = [];
  if (!parts.length) return { hits: [], warnings, unavailable: false };
  const byId = new Map();
  let unavailable = false;
  let failed = false;
  const results = await mapLimitSettled(parts, 3, async (part) => {
    const cql = `type = page AND (text ~ ${phrase(part)} OR title ~ ${phrase(part)}) ORDER BY lastmodified DESC`;
    const { hits, more } = await confluence.searchAll(as, cql, { max: MAX_DOCUMENTS, budget: dl.budget });
    return { part, hits, more };
  });
  // Drawings, BOM sheets and control plans are often attached files; Confluence indexes their text.
  const files = (
    await mapLimitSettled(parts, 4, async (part) => {
      const { hits, more } = await confluence.searchAll(as, `type = attachment AND text ~ ${phrase(part)}`, { max: 100, budget: dl.budget });
      return { part, hits, more };
    })
  ).map((r) => ({ ...r, files: true }));
  for (const r of [...results, ...files]) {
    if (!r.ok) {
      if (r.files) {
        logError('analysis.attachments', r.error);
        warnings.push('Attached files (PDF, Excel, drawings) could not be searched.');
        continue;
      }
      if (confluence.isUnavailable(r.error)) unavailable = true;
      else {
        warnings.push(`Confluence search failed for a part: ${r.error.message}`);
        if (mayPass(r.error)) failed = true;
      }
      continue;
    }
    if (r.value.more) warnings.push(`Only the first ${r.value.hits.length} ${r.files ? 'attached files' : 'documents'} that mention ${r.value.part} are listed; there are more.`);
    for (const h of r.value.hits) {
      // RippleGuard's own audit reports quote the part number; they are output, not controlled documents.
      if (/^ECO Audit Report — /.test(String(h.title || ''))) continue;
      const prev = byId.get(h.id);
      const file = h.attachment ? [{ name: h.attachment, part: r.value.part, excerpt: h.excerpt }] : [];
      if (prev) {
        prev.searchParts.push(r.value.part);
        prev.files.push(...file);
      } else byId.set(h.id, { ...h, searchParts: [r.value.part], files: file });
    }
  }
  if (unavailable) warnings.push('Confluence is not available on this site (or the app cannot access it); documents were not searched.');
  return { hits: Array.from(byId.values()), warnings, unavailable, failed };
}

/** Is this failure worth a retry later? A 4xx (other than a timeout or rate limit) would fail the same way again. */
function mayPass(err) {
  const s = Number(err?.status);
  return !(s >= 400 && s < 500) || s === 408 || s === 429;
}

/** Ids of the pages that mention any of the parts, as the app sees them. */
async function pageIdsSeenByApp(parts, dl) {
  if (!parts.length) return [];
  const cql = `type = page AND (${parts.map((p) => `text ~ ${phrase(p)}`).join(' OR ')})`;
  const { hits } = await confluence.searchAll('app', cql, { max: 100, budget: dl.budget });
  return hits.filter((h) => !/^ECO Audit Report — /.test(String(h.title || ''))).map((h) => String(h.id));
}

async function searchTickets(as, parts, ecoKey, dl) {
  if (!parts.length) return { issues: [], more: false };
  const textClause = parts.map((p) => `text ~ ${phrase(p)}`).join(' OR ');
  const jql = `(${textClause}) AND statusCategory != Done${ecoKey ? ` AND key != ${ecoKey}` : ''} ORDER BY updated DESC`;
  const issues = await withTimeout(
    jira.searchJql(as, jql, {
      fields: ['summary', 'status', 'labels', 'project', 'assignee', 'duedate', 'issuetype', 'description', 'parent'],
      max: MAX_TICKETS + 1,
      pageSize: 100
    }),
    dl.budget(10000),
    'jql search'
  );
  return { issues: issues.slice(0, MAX_TICKETS), more: issues.length > MAX_TICKETS };
}

function safeDocKind(title, labels) {
  try {
    return classifyDocKind(title || '', labels || []) || 'other';
  } catch {
    return 'other';
  }
}
function safeSnippets(storage, part) {
  try {
    return (extractTextSnippets(storage, part, 90) || []).slice(0, 2);
  } catch {
    return [];
  }
}
function safeSafety(text) {
  try {
    return detectSafetySignals(text || '') || [];
  } catch {
    return [];
  }
}

async function buildDocuments(as, { hits, linkedDocs, parts, capabilities, dl, warnings, bomEdges }) {
  const docs = hits.map((h) => ({
    id: h.id,
    title: h.title,
    url: h.url,
    spaceKey: h.spaceKey,
    spaceName: h.spaceName,
    spaceId: null,
    docKind: safeDocKind(h.title, h.labels),
    matches: [],
    safetySignals: [],
    ownerAccountId: h.ownerAccountId || null,
    ownerName: null,
    lastModified: h.lastModified,
    version: h.version,
    source: 'cql',
    depth: 1,
    _excerpt: h.excerpt,
    _searchParts: h.searchParts,
    _files: h.files || []
  }));
  const known = new Set(docs.map((d) => d.id));
  for (const l of linkedDocs) {
    if (known.has(l.id)) {
      continue;
    }
    known.add(l.id);
    docs.push({
      id: l.id,
      title: l.title || `Page ${l.id}`,
      url: l.url,
      spaceKey: null,
      spaceName: null,
      spaceId: null,
      docKind: safeDocKind(l.title || ''),
      matches: [],
      safetySignals: [],
      ownerAccountId: null,
      ownerName: null,
      lastModified: null,
      version: null,
      source: 'remote-link',
      depth: 1,
      _excerpt: '',
      _searchParts: []
    });
  }
  docs.sort((a, b) => (DOC_KIND_PRIORITY[a.docKind] ?? 9) - (DOC_KIND_PRIORITY[b.docKind] ?? 9));

  if (capabilities.confluence) {
    const top = docs.slice(0, MAX_BODY_FETCH);
    const fetched = await mapLimitSettled(top, 8, async (d, i) => {
      if (dl.remaining() < (i < 15 ? 1500 : BODY_RESERVE_MS)) return null;
      return confluence.getPage(as, d.id, { body: true, timeoutMs: dl.budget(6000) });
    });
    let failures = 0;
    fetched.forEach((r, i) => {
      const d = top[i];
      if (!r.ok || !r.value) {
        if (!r.ok) failures++;
        return;
      }
      const p = r.value;
      const text = storageToText(p.storage);
      d.title = p.title || d.title;
      d.url = p.url || d.url;
      d.spaceId = p.spaceId;
      d.version = p.version ?? d.version;
      d.lastModified = p.lastModified || d.lastModified;
      d.ownerAccountId = p.ownerId || p.authorId || d.ownerAccountId;
      d.matches = parts.flatMap((part) => safeSnippets(p.storage, part));
      if (!d.matches.length) d.matches = findPartSnippets(text, parts, 2);
      d.safetySignals = safeSafety(`${p.title}\n${text}`);
      d.docKind = safeDocKind(d.title, []) === 'other' ? d.docKind : safeDocKind(d.title, []);
      d._bodyFetched = true;
      if (d.docKind === 'bom') d._bomEdges = bomEdgesOfPage({ id: d.id, title: d.title, url: d.url, storage: p.storage });
    });
    if (failures) warnings.push(`${failures} document(s) could not be read in full; excerpts were used.`);
  }

  const unread = docs.filter((d) => !d._bodyFetched && d.source !== 'remote-link').length;
  if (capabilities.confluence && unread) warnings.push(`${unread} document(s) were found but not read in full, so a safety note in them may be missed. Review them by hand.`);

  // Remote-link pages that could not be read are dropped (no access or deleted)
  const out = [];
  for (const d of docs) {
    if (d.source === 'remote-link' && !d._bodyFetched && capabilities.confluence) continue;
    if (!d._bodyFetched) {
      const ex = d._excerpt || '';
      d.matches = findPartSnippets(ex, parts, 1);
      if (!d.matches.length) d.matches = (d._searchParts || []).map((part) => ({ part, snippet: truncate(ex, 200) }));
      d.safetySignals = safeSafety(`${d.title}\n${ex}`);
    }
    if (d._files?.length) {
      const names = unique(d._files.map((f) => f.name));
      d.attachments = names.slice(0, 10);
      d.title = `${d.title} (attached: ${names.slice(0, 2).join(', ')}${names.length > 2 ? `, +${names.length - 2}` : ''})`;
      if (d.docKind === 'other') d.docKind = safeDocKind(names.join(' '));
      d.matches = [...d.matches, ...d._files.slice(0, 4).map((f) => ({ part: f.part, snippet: truncate(`${f.name}: ${f.excerpt || 'mentions the part'}`, 200) }))];
      d.safetySignals = unique([...d.safetySignals, ...safeSafety(d._files.map((f) => `${f.name}\n${f.excerpt}`).join('\n'))]);
    }
    delete d._files;
    if (d._bomEdges) bomEdges.push(...d._bomEdges);
    delete d._bomEdges;
    delete d._excerpt;
    delete d._searchParts;
    delete d._bodyFetched;
    out.push(d);
  }
  return out;
}

function classifyTickets(issues, { config, ecoKey, parts, siteUrl }) {
  const tickets = [];
  const conflicts = [];
  const approvalLabel = String(config.approvalLabel || 'rippleguard-approval').toLowerCase();
  for (const i of issues) {
    const f = i.fields || {};
    const labels = (f.labels || []).map((l) => String(l).toLowerCase());
    if (labels.includes(approvalLabel)) continue;
    if (ecoKey && (i.key === ecoKey || f.parent?.key === ecoKey)) continue;
    let text = `${f.summary || ''}\n`;
    try {
      text += f.description && typeof f.description === 'object' ? adfToText(f.description) : String(f.description || '');
    } catch {
      /* ignore */
    }
    let matched = parts.filter((p) => mentionsPart(text, p));
    // Found through a comment or custom field: worth listing as a ticket, not proof that another ECO changes the part.
    const stated = matched.length > 0;
    if (!stated) matched = parts.slice(0, 1);
    const status = f.status?.name || 'Unknown';
    const url = jira.issueUrl(siteUrl, i.key);
    const qtyMatch = /\b(?:qty|quantity)\s*[:=]?\s*(\d[\d,]*)|\b(\d[\d,]*)\s*(?:pcs|pieces|units)\b/i.exec(text);
    const qty = qtyMatch ? Number(String(qtyMatch[1] || qtyMatch[2]).replace(/,/g, '')) || null : null;
    if (isEco(i, config) && stated) {
      conflicts.push({ key: i.key, id: String(i.id), url, summary: f.summary || '', status, sharedParts: matched });
      continue;
    }
    const isServiceDesk = f.project?.projectTypeKey === 'service_desk';
    const supplierish = labels.some((l) => SUPPLIER_LABEL_RE.test(l)) || SUPPLIER_SUMMARY_RE.test(f.summary || '');
    tickets.push({
      key: i.key,
      id: String(i.id),
      url,
      summary: f.summary || '',
      status,
      statusCategory: statusCategoryOf(f.status),
      kind: supplierish ? 'supplier-order' : isServiceDesk ? 'jsm-request' : 'work-item',
      projectKey: f.project?.key || null,
      assigneeAccountId: f.assignee?.accountId || null,
      assigneeName: f.assignee?.displayName || null,
      dueDate: f.duedate || null,
      matches: matched.map((part) => ({ part })),
      qty,
      source: isServiceDesk ? 'jsm' : 'jql',
      isServiceDesk
    });
  }
  return { tickets, conflicts };
}

async function filterForUser(accountId, { documents, tickets, conflicts }, warnings) {
  if (!accountId) {
    warnings.push('No initiating user was known, so permission-filtered results are empty.');
    return { documents: [], tickets: [], conflicts: [] };
  }
  const [allowedDocs, allowedIssues] = await Promise.all([
    mapLimit(documents, 10, async (d) => ((await confluence.canUserReadPage(accountId, d.id)) ? d : null)),
    jira.filterBrowsableIssueIds(accountId, [...tickets.map((t) => t.id), ...conflicts.map((c) => c.id)], Object.fromEntries([...tickets, ...conflicts].map((x) => [String(x.id), x.key]))).catch((err) => {
      logError('analysis.permissionCheck', err);
      return new Set();
    })
  ]);
  const docs = allowedDocs.filter(Boolean);
  const t = tickets.filter((x) => allowedIssues.has(String(x.id)));
  const c = conflicts.filter((x) => allowedIssues.has(String(x.id)));
  const hidden = documents.length - docs.length + tickets.length - t.length + conflicts.length - c.length;
  if (hidden) warnings.push(`${hidden} item(s) were hidden because the initiating user cannot view them.`);
  return { documents: docs, tickets: t, conflicts: c };
}

function buildPeople({ documents, tickets, config, workload }) {
  const map = new Map();
  const add = (accountId, displayName, role, source) => {
    if (!accountId) return;
    const p = map.get(accountId) || { accountId, displayName: displayName || null, roles: [], source, openWorkload: workload[accountId] ?? null };
    if (!p.displayName && displayName) p.displayName = displayName;
    if (!p.roles.includes(role)) p.roles.push(role);
    map.set(accountId, p);
  };
  for (const d of documents) add(d.ownerAccountId, d.ownerName, 'doc-owner', 'confluence');
  for (const t of tickets) add(t.assigneeAccountId, t.assigneeName, t.kind === 'supplier-order' ? 'supplier-ticket-assignee' : 'ticket-assignee', 'jira');
  for (const [deptId, dept] of Object.entries(config.departments || {})) {
    for (const a of dept.approvers || []) add(a.accountId, a.displayName, `approver:${deptId}`, 'config');
  }
  for (const p of map.values()) if (p.openWorkload === null) delete p.openWorkload;
  return Array.from(map.values());
}

/* --------------------------------------------------------------- compute */

/**
 * Run the deterministic domain over a profile + impacts.
 * `evidence` may be an object or a function of the computed `{ classification, departments }` (compliance evidence
 * depends on which approvals the routed departments already have). `excludeAccountIds` are never routed as approvers.
 */
export async function computeAnalysis({ profile, impacts, config, evidence, excludeAccountIds = [], stickyDepartments = [] }) {
  // Live open-workload numbers (Teamwork Graph / JQL) override anything stored on configured approvers.
  const load = new Map((impacts.people || []).filter((p) => typeof p.openWorkload === 'number').map((p) => [p.accountId, p.openWorkload]));
  const cfg = {
    ...config,
    departments: Object.fromEntries(
      Object.entries(config.departments || {}).map(([id, d]) => [
        id,
        { ...d, approvers: (d.approvers || []).map((a) => (load.has(a.accountId) ? { ...a, openWorkload: load.get(a.accountId) } : a)) }
      ])
    )
  };
  const classification = await classifyChange(profile, impacts);
  const departments = await determineDepartments(profile, classification, impacts, cfg, { excludeAccountIds, stickyDepartments });
  const risk = await scoreRisk(profile, classification, impacts);
  const delay = await estimateDelay(classification, departments, impacts);
  const disposition = await recommendDisposition(profile, classification, risk);
  const compliance = await mapCompliance(profile, classification, typeof evidence === 'function' ? await evidence({ classification, departments }) : evidence);
  return { classification, departments, risk, delay, disposition, compliance };
}

function partsOf(profile) {
  const current = profile.currentPart || null;
  const proposed = profile.proposedPart || null;
  return { current, proposed, all: unique([current, proposed, ...(profile.additionalParts || [])].filter(Boolean)) };
}

function searchPartsOf(profile) {
  return unique([profile.currentPart, ...(profile.additionalParts || [])].filter(Boolean));
}

async function finish(analysis, config, dl) {
  try {
    analysis.graph = await buildGraph(analysis);
  } catch (err) {
    logError('analysis.graph', err);
    analysis.graph = { nodes: [], edges: [] };
    analysis.warnings.push('The impact graph could not be built.');
  }
  const budget = dl.remaining() - 2500;
  if (budget < 2500 && config?.ai?.narratives) {
    const { text } = await generateNarrative(analysis, { ...config, ai: { ...config.ai, narratives: false } });
    analysis.narrative = text;
    analysis.narrativeSource = 'template';
    analysis.warnings.push('AI narrative skipped to stay within the time budget; template narrative used.');
  } else {
    const n = await generateNarrative(analysis, config, { timeoutMs: Math.min(12000, Math.max(2500, budget)) });
    analysis.narrative = n.text;
    analysis.narrativeSource = n.source;
    if (n.warning) analysis.warnings.push(n.warning);
  }
  return analysis;
}

/* ------------------------------------------------------------ runAnalysis */

/** Time budgets. Forge UI resolvers are cut off after 25 s, so callers that do more work pass a smaller one. */
const USER_BUDGET_MS = 21000;
const APP_BUDGET_MS = 60000;

/** `[{ id, number }]` of every change revision analysed for an ECO. */
function revisionHistory(ecoIndex, prior) {
  const list = [...(ecoIndex?.revisions || [])];
  if (prior?.revision?.id && !list.some((r) => r.id === prior.revision.id)) list.push({ id: prior.revision.id, number: prior.revision.number || 1 });
  return list;
}

/** A revision keeps its number when it comes back; new content gets the next number. */
function revisionNumberFor(history, id) {
  const known = history.find((r) => r.id === id);
  return known ? known.number : history.reduce((max, r) => Math.max(max, Number(r.number) || 0), 0) + 1;
}

/**
 * Full analysis of an ECO. Persists analysis + holds + ECO index + ledger event.
 * @param {{ issueKey: string, accountId?: string, mode?: 'user'|'app', cloudId?: string, force?: boolean, budgetMs?: number }} args
 */
export async function runAnalysis({ issueKey, accountId = null, mode = 'user', cloudId = null, force = false, budgetMs = null }) {
  const dl = deadline(budgetMs || (mode === 'app' ? APP_BUDGET_MS : USER_BUDGET_MS));
  const as = mode === 'app' ? 'app' : 'user';
  const started = Date.now();
  const [config, issue, siteUrl] = await Promise.all([getConfig(), loadIssue(as, issueKey), jira.getSiteUrl(as)]);
  const ecoKey = issue.key;

  if (mode === 'app') {
    const allowed = await jira.filterBrowsableIssueIds(accountId, [issue.id], { [String(issue.id)]: issue.key });
    if (!allowed.has(String(issue.id))) throw new AppError(ErrorCodes.FORBIDDEN, `The initiating user cannot view ${ecoKey}.`);
  }
  if (cloudId) await kvSet('cloudId', cloudId).catch(() => {});

  const [{ profile: loaded, stored }, prior, ledger, ecoIndex] = await Promise.all([
    getProfile(as, issue, config),
    getAnalysis(ecoKey),
    getLedger(ecoKey).catch(() => []),
    getEcoIndex(ecoKey).catch(() => null)
  ]);
  const detected = isEco(issue, config);
  if (!detected && !stored && !prior && !force) {
    throw new AppError(ErrorCodes.NOT_ECO, `${ecoKey} is not detected as an ECO. Add the "eco" label, use an ECO issue type, or save an ECO profile first.`);
  }

  // The revision is taken from the profile as stored or inferred, before any AI fill-in or config default,
  // so the gate can recompute it deterministically and detect later edits.
  // A released ECO keeps the terms it was signed on; an open one is re-read by today's rules.
  const base = changeRevision(loaded, statusCategoryOf(issue.fields?.status) === 'done' ? prior?.revision : null);
  const history = revisionHistory(ecoIndex, prior);
  const revision = { id: base.id, number: revisionNumberFor(history, base.id), snapshot: base.snapshot, fingerprint: base.fingerprint };
  const createdAt = new Date().toISOString();

  const warnings = [];
  let profile = { ...loaded, ecoKey };
  if (!profile.currentPart) {
    const intent = await extractIntentWithLlm(`${issue.fields?.summary || ''}\n${issueDescriptionText(issue)}`, config, { timeoutMs: dl.budget(6000) });
    if (intent) {
      profile = { ...profile, currentPart: intent.currentPart, proposedPart: profile.proposedPart || intent.proposedPart };
      warnings.push('The changed part was extracted by AI from the description; please confirm it in the ECO profile.');
    } else {
      warnings.push('No part number was found in this ECO. Set the current part in the ECO profile for a complete analysis.');
    }
  }
  if (!profile.regulatoryFrameworks?.length) profile.regulatoryFrameworks = [...(config.frameworks || [])];
  if (!profile.title) profile.title = issue.fields?.summary || ecoKey;

  const said = loaded.statedParts?.[0];
  const using = statedPartsOf({ currentPart: profile.currentPart, proposedPart: profile.proposedPart })[0];
  if (stored && said && using && said !== using) warnings.push(`The work item text names ${said}, but the saved ECO profile says ${using}. The profile was used: check which one is right.`);

  const parts = partsOf(profile);
  const gathered = await gatherImpacts({
    as,
    mode,
    accountId,
    cloudId,
    config,
    ecoKey,
    ecoIssueId: issue.id,
    parts: searchPartsOf(profile),
    proposedPart: profile.proposedPart,
    siteUrl,
    dl
  });

  const types = new Set(ledger.map((e) => e.type));
  let approvalGate = null;
  const evidence = async ({ departments }) => {
    // Assess existing approvals against this revision (they are bound to the revision they were created for).
    try {
      approvalGate = await withTimeout(
        evaluateGate(ecoKey, {
          as,
          config,
          issue,
          analysis: { ecoKey, createdAt, revision, departments, parts, profile, impacts: gathered.impacts },
          recordEvents: false,
          timeoutMs: dl.budget(4000)
        }),
        dl.budget(5000),
        'approvals'
      );
    } catch (err) {
      logError('analysis.approvals', err, { ecoKey });
      warnings.push('Existing approvals could not be checked.');
    }
    const required = departments.filter((d) => d.required);
    const current = (approvalGate?.approvals || []).filter((a) => a.current);
    return {
      analyzed: true,
      approvalsCreated: current.length > 0,
      approvalsComplete: current.length > 0 && required.every((d) => current.some((a) => a.department === d.id)) && current.every((a) => a.state === 'approved'),
      redlinesPosted: types.has('REDLINES_POSTED'),
      reportPublished: types.has('REPORT_PUBLISHED')
    };
  };
  const excludeAccountIds = config.approvalPolicy?.independentApprover ? unique([issue.fields?.reporter?.accountId, issue.fields?.creator?.accountId]) : [];
  // Requirements only ratchet up within a revision: someone who sees fewer documents can't weaken the gate.
  const stickyDepartments = unique([
    ...(ecoIndex?.requiredByRevision?.[revision.id] || []),
    ...(prior?.revision?.id === revision.id ? (prior.departments || []).filter((d) => d.required).map((d) => d.id) : [])
  ]);
  const computed = await computeAnalysis({ profile, impacts: gathered.impacts, config, evidence, excludeAccountIds, stickyDepartments });

  const analysis = {
    id: `${ecoKey}-${Date.now()}`,
    ecoKey,
    ecoUrl: jira.issueUrl(siteUrl, ecoKey),
    ecoSummary: issue.fields?.summary || '',
    ecoStatus: issue.fields?.status?.name || null,
    createdAt,
    initiatorAccountId: accountId,
    mode: 'analysis',
    runAs: mode,
    profile,
    parts,
    ...computed,
    impacts: gathered.impacts,
    narrative: '',
    narrativeSource: 'template',
    graph: { nodes: [], edges: [] },
    sources: gathered.sources,
    capabilities: gathered.capabilities,
    warnings: [...warnings, ...gathered.warnings],
    incomplete: gathered.incomplete,
    hiddenDocuments: gathered.hiddenDocuments,
    revision,
    restricted: null
  };
  await finish(analysis, config, dl);

  const persisted = await saveAnalysis(analysis);
  await persistHolds({ analysis, issue, prior, ecoIndex, history, gate: approvalGate });
  await appendLedgerSafe(ecoKey, {
    type: 'ECO_ANALYZED',
    actorAccountId: accountId,
    summary: `Impact analysis of revision ${revision.number}: risk ${analysis.risk.score} (${analysis.risk.band}), ${analysis.impacts.documents.length} document(s), ${analysis.impacts.tickets.length} ticket(s), ${analysis.impacts.conflicts.length} conflict(s)`,
    data: {
      revision: revision.id,
      revisionNumber: revision.number,
      riskScore: analysis.risk.score,
      riskBand: analysis.risk.band,
      changeClass: analysis.classification.changeClass,
      parts: parts.all,
      counts: {
        documents: analysis.impacts.documents.length,
        tickets: analysis.impacts.tickets.length,
        conflicts: analysis.impacts.conflicts.length,
        departments: analysis.departments.filter((d) => d.required).length
      },
      delayDays: analysis.delay.days,
      runAs: mode
    }
  });
  log('analysis.done', { ecoKey, mode, ms: Date.now() - started, risk: analysis.risk.score, docs: analysis.impacts.documents.length, tickets: analysis.impacts.tickets.length });
  return persisted;
}

/** Write the part holds and the small ECO index the trigger reads. Released (Done) ECOs hold nothing. */
async function persistHolds({ analysis, issue, prior, ecoIndex, history, gate }) {
  const { ecoKey, parts, revision } = analysis;
  const statusCat = statusCategoryOf(issue.fields?.status);
  const active = statusCat !== 'done';
  const required = analysis.departments.filter((d) => d.required);
  const current = (gate?.approvals || []).filter((a) => a.current);
  const pending = gate
    ? unique([...current.filter((a) => a.state !== 'approved').map((a) => a.departmentLabel), ...required.filter((d) => !current.some((a) => a.department === d.id)).map((d) => d.label)])
    : required.map((d) => d.label);
  const held = holdPartsOf(analysis);
  try {
    for (const part of held) {
      await upsertHold({
        part,
        ecoKey,
        ecoSummary: analysis.ecoSummary,
        ecoUrl: analysis.ecoUrl,
        status: issue.fields?.status?.name || 'Open',
        riskScore: analysis.risk.score,
        riskBand: analysis.risk.band,
        proposedPart: parts.proposed,
        pendingApprovals: pending,
        revisionId: revision.id,
        assemblies: (analysis.impacts.assemblies || []).map((a) => ({ part: a.part, source: a.source })),
        active,
        inactiveReason: active ? null : 'released'
      });
    }
    const removed = unique([...(prior?.parts?.all || []), ...(ecoIndex?.parts || [])]).filter((p) => !held.includes(p));
    if (removed.length) await updateHoldsForEco(ecoKey, removed, { active: false, inactiveReason: 'removed', pendingApprovals: [] });
  } catch (err) {
    logError('analysis.holds', err, { ecoKey });
    analysis.warnings.push('Part holds could not be updated.');
  }
  try {
    const revisions = history.some((r) => r.id === revision.id) ? history : [...history, { id: revision.id, number: revision.number }];
    await updateEcoIndex(ecoKey, (prev) => ({
      requiredByRevision: Object.fromEntries([...Object.entries(prev.requiredByRevision || {}).filter(([id]) => id !== revision.id), [revision.id, required.map((d) => d.id)]].slice(-10)),
      ecoId: String(issue.id),
      parts: held,
      revisionId: revision.id,
      revisionNumber: revision.number,
      revisions: revisions.slice(-50),
      statusCategory: statusCat,
      active
    }));
  } catch (err) {
    logError('analysis.ecoIndex', err, { ecoKey });
    analysis.warnings.push('The ECO index could not be updated.');
  }
}

/* --------------------------------------------------------------- simulate */

/**
 * What-if simulation. Nothing is written.
 * @param {{ currentPart, proposedPart?, description?, productLine?, changeType?, fff?, interchangeable?, safetyCritical?, regulated? }} input
 */
export async function simulate(input, accountId = null, { mode = 'user', cloudId = null, budgetMs = null } = {}) {
  const dl = deadline(budgetMs || USER_BUDGET_MS);
  const currentPart = cleanPart(String(input?.currentPart || ''));
  if (!currentPart) throw new AppError(ErrorCodes.VALIDATION, 'A valid current part number is required (for example BC-X200).');
  const proposedPart = input?.proposedPart ? cleanPart(String(input.proposedPart)) : null;
  if (input?.proposedPart && !proposedPart) throw new AppError(ErrorCodes.VALIDATION, `Invalid proposed part number: ${input.proposedPart}`);
  const as = mode === 'app' ? 'app' : 'user';
  const [config, siteUrl] = await Promise.all([getConfig(), jira.getSiteUrl(as)]);

  const description = String(input?.description || '').slice(0, 8000);
  const summary = proposedPart ? `Replace ${currentPart} with ${proposedPart}` : `Change ${currentPart}`;
  let inferred;
  try {
    inferred = await inferProfile({ key: null, summary, description, labels: [] }, config);
  } catch (err) {
    logError('simulate.infer', err);
    inferred = {};
  }
  const overrides = {};
  for (const k of ['productLine', 'changeType', 'fff', 'interchangeable', 'safetyCritical', 'regulated', 'regulatoryFrameworks', 'inventory', 'effectivity', 'reason', 'additionalParts']) {
    if (input?.[k] !== undefined && input?.[k] !== null && input?.[k] !== '') overrides[k] = input[k];
  }
  const profile = sanitizeProfile({ ...inferred, ...overrides, title: summary, currentPart, proposedPart, description: description || inferred.description || summary }, { ecoKey: null, source: 'inferred' });
  if (!profile.regulatoryFrameworks.length) profile.regulatoryFrameworks = [...(config.frameworks || [])];

  const gathered = await gatherImpacts({ as, mode, accountId, cloudId, config, ecoKey: null, ecoIssueId: null, parts: searchPartsOf(profile), proposedPart: profile.proposedPart, siteUrl, dl });
  const evidence = { analyzed: true, approvalsCreated: false, approvalsComplete: false, redlinesPosted: false, reportPublished: false };
  const computed = await computeAnalysis({ profile, impacts: gathered.impacts, config, evidence });
  const analysis = {
    id: `sim-${Date.now()}`,
    ecoKey: null,
    createdAt: new Date().toISOString(),
    initiatorAccountId: accountId,
    mode: 'simulation',
    profile,
    parts: partsOf(profile),
    ...computed,
    impacts: gathered.impacts,
    narrative: '',
    narrativeSource: 'template',
    graph: { nodes: [], edges: [] },
    sources: gathered.sources,
    capabilities: gathered.capabilities,
    warnings: gathered.warnings
  };
  await finish(analysis, config, dl);
  log('simulate.done', { part: currentPart, risk: analysis.risk.score });
  return analysis;
}


