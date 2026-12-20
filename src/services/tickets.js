/**
 * Sort Jira search results into supplier orders, service requests, other work and conflicting ECOs.
 */
import { adfToText } from '../domain/index.js';
import * as jira from './jira.js';
import { isEco } from './ecoProfile.js';
import { mentionsPart, statusCategoryOf } from './util.js';

const SUPPLIER_LABEL_RE = /^(supplier|supplier-order|po|purchase|purchasing|procurement|vendor)/i;
const SUPPLIER_SUMMARY_RE = /\bPO[-\s#]?\d+|\bsupplier\b|\bvendor\b|\bpurchase order\b/i;

export const TICKET_FIELDS = ['summary', 'status', 'labels', 'project', 'assignee', 'duedate', 'issuetype', 'description', 'parent'];

export function classifyTickets(issues, { config, ecoKey, parts, siteUrl }) {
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
