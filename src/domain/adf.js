/**
 * Atlassian Document Format (ADF) helpers: ADF -> plain text, plain text -> ADF, and node builders.
 * Pure; no I/O.
 */
import { arr, isPlainObject, str } from './util.js';

const BLOCK_SEP = '\n\n';

function inlineText(nodes) {
  return arr(nodes).map(nodeToText).join('');
}

function blocksText(nodes, sep = BLOCK_SEP) {
  return arr(nodes)
    .map(nodeToText)
    .map((t) => t.replace(/\s+$/g, ''))
    .filter((t) => t.length > 0)
    .join(sep);
}

function listText(node, ordered) {
  const start = Number(node?.attrs?.order) || 1;
  return arr(node.content)
    .map((item, i) => {
      const marker = ordered ? `${start + i}. ` : '- ';
      const parts = arr(item?.content).map((child) => {
        if (child?.type === 'bulletList' || child?.type === 'orderedList') {
          return nodeToText(child)
            .split('\n')
            .map((l) => `  ${l}`)
            .join('\n');
        }
        return nodeToText(child);
      });
      return marker + parts.filter(Boolean).join('\n');
    })
    .join('\n');
}

function nodeToText(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (!isPlainObject(node)) return '';
  const attrs = node.attrs || {};
  switch (node.type) {
    case 'doc':
      return blocksText(node.content);
    case 'text':
      return str(node.text);
    case 'hardBreak':
      return '\n';
    case 'paragraph':
      return inlineText(node.content);
    case 'heading':
      return inlineText(node.content);
    case 'bulletList':
      return listText(node, false);
    case 'orderedList':
      return listText(node, true);
    case 'listItem':
      return blocksText(node.content, '\n');
    case 'taskList':
      return arr(node.content).map((t) => `[${t?.attrs?.state === 'DONE' ? 'x' : ' '}] ${inlineText(t?.content)}`).join('\n');
    case 'taskItem':
      return inlineText(node.content);
    case 'codeBlock':
      return inlineText(node.content);
    case 'blockquote':
      return blocksText(node.content, '\n')
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
    case 'panel':
    case 'expand':
    case 'nestedExpand': {
      const title = str(attrs.title);
      const body = blocksText(node.content, '\n');
      return title ? `${title}\n${body}` : body;
    }
    case 'table':
      return arr(node.content).map(nodeToText).filter(Boolean).join('\n');
    case 'tableRow':
      return arr(node.content)
        .map((c) => blocksText(c?.content, ' ').replace(/\n/g, ' ').trim())
        .join(' | ');
    case 'tableCell':
    case 'tableHeader':
      return blocksText(node.content, ' ');
    case 'mention': {
      const t = str(attrs.text);
      return t ? (t.startsWith('@') ? t : `@${t}`) : `@${str(attrs.id) || 'user'}`;
    }
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return str(attrs.url) || (attrs.data && str(attrs.data.url)) || '';
    case 'emoji':
      return str(attrs.text) || str(attrs.shortName);
    case 'status':
      return str(attrs.text);
    case 'date': {
      const ts = Number(attrs.timestamp);
      return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '';
    }
    case 'rule':
      return '---';
    case 'mediaSingle':
    case 'mediaGroup':
    case 'media':
      return '';
    default:
      // unknown node: best effort over children
      if (Array.isArray(node.content)) {
        const inlineOnly = node.content.every((c) => c && (c.type === 'text' || c.type === 'hardBreak' || c.type === 'mention'));
        return inlineOnly ? inlineText(node.content) : blocksText(node.content);
      }
      return str(node.text);
  }
}

/**
 * Convert an ADF document (or any ADF node, or a plain string) to readable plain text.
 * @param {unknown} adf
 * @returns {string}
 */
export function adfToText(adf) {
  if (typeof adf === 'string') return adf;
  return nodeToText(adf).replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Convert plain text to an ADF document: blank lines separate paragraphs, single newlines become hardBreaks.
 * @param {unknown} text
 * @returns {{type:'doc', version:1, content:any[]}}
 */
export function textToAdf(text) {
  const s = str(text).replace(/\r\n?/g, '\n');
  const paras = s
    .split(/\n[ \t]*\n+/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim().length > 0);
  const content = paras.map((p) => {
    const lines = p.split('\n');
    const inline = [];
    lines.forEach((line, i) => {
      if (i > 0) inline.push({ type: 'hardBreak' });
      if (line.length > 0) inline.push({ type: 'text', text: line });
    });
    return { type: 'paragraph', content: inline };
  });
  return { type: 'doc', version: 1, content: content.length ? content : [{ type: 'paragraph', content: [] }] };
}

// ---------------------------------------------------------------- builders

const flat = (xs) => xs.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false);

function toInline(x) {
  if (typeof x === 'string' || typeof x === 'number') {
    const t = String(x);
    return t.length ? [{ type: 'text', text: t }] : [];
  }
  if (isPlainObject(x)) return [x];
  return [];
}

const INLINE_TYPES = new Set(['text', 'hardBreak', 'mention', 'emoji', 'inlineCard', 'status', 'date']);

function toBlock(x) {
  if (typeof x === 'string' || typeof x === 'number') return p(String(x));
  if (isPlainObject(x)) return INLINE_TYPES.has(x.type) ? p(x) : x;
  return null;
}

/** Text node with marks. */
function text(t, marks) {
  const s = str(t);
  if (!s) return null;
  const node = { type: 'text', text: s };
  if (marks && marks.length) node.marks = marks;
  return node;
}

/** ADF document from blocks (strings become paragraphs). */
function doc(...blocks) {
  const content = flat(blocks).map(toBlock).filter(Boolean);
  return { type: 'doc', version: 1, content };
}

/** Paragraph from inline nodes / strings. */
function p(...inline) {
  return { type: 'paragraph', content: flat(inline).flatMap(toInline) };
}

/** Heading (level clamped 1..6). */
function h(level, ...inline) {
  const lv = Math.min(6, Math.max(1, Number(level) || 2));
  return { type: 'heading', attrs: { level: lv }, content: flat(inline).flatMap(toInline) };
}

/** Bullet list; each item may be a string, an inline node, an array of inline nodes, or a block node. */
function bullets(items) {
  const list = arr(items).filter((i) => i !== null && i !== undefined && i !== '');
  return {
    type: 'bulletList',
    content: list.map((item) => {
      let blocks;
      if (Array.isArray(item)) blocks = [p(...item)];
      else if (isPlainObject(item) && !INLINE_TYPES.has(item.type)) blocks = [item];
      else blocks = [p(item)];
      return { type: 'listItem', content: blocks };
    }),
  };
}

/** Table from rows of cells (strings, inline nodes or arrays). First row is a header unless opts.header === false. */
function table(rows, opts = {}) {
  const header = opts.header !== false;
  const rs = arr(rows).filter(Array.isArray);
  return {
    type: 'table',
    attrs: { isNumberColumnEnabled: false, layout: 'default' },
    content: rs.map((cells, ri) => ({
      type: 'tableRow',
      content: cells.map((cell) => ({
        type: header && ri === 0 ? 'tableHeader' : 'tableCell',
        attrs: {},
        content: [
          isPlainObject(cell) && !INLINE_TYPES.has(cell.type) ? cell : p(...(Array.isArray(cell) ? cell : [cell])),
        ],
      })),
    })),
  };
}

/** Linked text node. */
function link(label, href) {
  const url = str(href);
  const t = str(label) || url;
  if (!t) return null;
  return url ? text(t, [{ type: 'link', attrs: { href: url } }]) : text(t);
}

/** Bold text node. */
function strong(t) {
  return text(t, [{ type: 'strong' }]);
}

/** Inline code text node. */
function code(t) {
  return text(t, [{ type: 'code' }]);
}

/** Panel block (info | note | warning | success | error). */
function panel(panelType, ...blocks) {
  const allowed = ['info', 'note', 'warning', 'success', 'error'];
  const type = allowed.includes(panelType) ? panelType : 'info';
  const content = flat(blocks).map(toBlock).filter(Boolean);
  return { type: 'panel', attrs: { panelType: type }, content: content.length ? content : [p('')] };
}

/** ADF builders. */
export const adf = Object.freeze({ doc, p, h, bullets, table, link, strong, panel, text, code });
