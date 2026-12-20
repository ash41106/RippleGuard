/**
 * In-memory Jira + Confluence + Forge KVS for integration tests. Install it with `installFakeSite()`; every
 * service module then talks to this object. KVS writes honour `keyPolicy: 'FAIL_IF_EXISTS'` atomically and
 * every call yields to the event loop first, so concurrency bugs actually interleave.
 */
import '../../scripts/_forge-runtime-stub.mjs';
import { setTransport, setGraphTransport } from '../../src/services/http.js';
import { setKvs } from '../../src/services/storage.js';
import { setChat } from '../../src/services/llm.js';

export const SITE = 'https://acme.atlassian.net';

export const STATUSES = {
  'To Do': { id: '1', category: 'new' },
  'In Progress': { id: '3', category: 'indeterminate' },
  'In Review': { id: '4', category: 'indeterminate' },
  Done: { id: '10001', category: 'done' },
  Rejected: { id: '10002', category: 'done' },
  Released: { id: '10003', category: 'done' },
  Cancelled: { id: '10004', category: 'done' },
  'Ready for Production': { id: '10005', category: 'indeterminate' },
  Shipped: { id: '10006', category: 'done' }
};

export const USERS = {
  'u-eng': { displayName: 'Erin Engineer', accountType: 'atlassian' },
  'u-qa': { displayName: 'Quinn Quality', accountType: 'atlassian' },
  'u-buyer': { displayName: 'Pat Buyer', accountType: 'atlassian' },
  'u-safety': { displayName: 'Sam Safety', accountType: 'atlassian' },
  'u-mfg': { displayName: 'Morgan Maker', accountType: 'atlassian' },
  'u-doc': { displayName: 'Dana Docs', accountType: 'atlassian' },
  'u-reg': { displayName: 'Riley Regs', accountType: 'atlassian' },
  'u-lead': { displayName: 'Lee Lead', accountType: 'atlassian' },
  'u-other': { displayName: 'Ollie Other', accountType: 'atlassian' },
  'app-user': { displayName: 'RippleGuard', accountType: 'app' },
  'bot-user': { displayName: 'Automation for Jira', accountType: 'app' }
};

export const adfDoc = (text) => ({ type: 'doc', version: 1, content: String(text).split('\n').map((t) => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })) });
const textOf = (node) => (!node ? '' : typeof node === 'string' ? node : [node.text || '', ...(node.content || []).map(textOf)].join(' '));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

const response = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: String(status),
  headers: { get: () => null },
  text: async () => (body === undefined ? '' : JSON.stringify(body)),
  json: async () => body
});

export class FakeSite {
  constructor() {
    this.kv = new Map();
    this.issues = new Map();
    this.props = new Map();
    this.changelogs = new Map();
    this.pages = new Map();
    this.comments = [];
    this.calls = [];
    this.failures = [];
    this.currentUser = 'u-eng';
    this.admins = new Set(['u-lead']);
    this.hiddenFromUser = new Set(); // issue keys invisible to the current user
    this.hiddenPages = new Set(); // page ids invisible to the current user
    this.readOnlyPages = new Set(); // page ids the user may read but not edit
    this.projectPermissions = new Map(); // accountId → Set of granted permissions (default: all)
    this.searchOverrides = new Map(); // key → stale copy returned by search
    this.subtasks = true;
    this.nextId = 10100;
    this.nextKey = 100;
    this.clock = Date.parse('2026-12-01T09:00:00Z');
  }

  now() {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  /* ------------------------------------------------------------ fixtures */

  statusOf(name) {
    const s = STATUSES[name];
    if (!s) throw new Error(`unknown status ${name}`);
    return { id: s.id, name, statusCategory: { key: s.category } };
  }

  person(accountId) {
    if (!accountId) return null;
    const u = USERS[accountId] || { displayName: accountId, accountType: 'atlassian' };
    return { accountId, displayName: u.displayName, accountType: u.accountType };
  }

  addIssue({ key, summary, description = '', labels = [], status = 'In Progress', reporter = 'u-eng', assignee = null, issuetype = { name: 'Task', subtask: false }, parent = null }) {
    const id = String(this.nextId++);
    const issue = {
      id,
      key,
      fields: {
        summary,
        description: adfDoc(description),
        labels: [...labels],
        issuetype,
        status: this.statusOf(status),
        project: { id: '1', key: key.split('-')[0], projectTypeKey: 'software' },
        assignee: this.person(assignee),
        reporter: this.person(reporter),
        creator: this.person(reporter),
        parent: parent ? { key: parent } : undefined,
        resolution: null,
        created: this.now(),
        updated: this.now(),
        duedate: null,
        priority: null
      }
    };
    this.issues.set(key, issue);
    return issue;
  }

  addPage({ id, title, storage, ownerId = 'u-doc', version = 1 }) {
    this.pages.set(String(id), { id: String(id), title, spaceId: '9', authorId: ownerId, ownerId, version: { number: version, createdAt: '2026-11-01T00:00:00Z' }, body: { storage: { value: storage } }, _links: { webui: `/spaces/MFG/pages/${id}`, base: `${SITE}/wiki` } });
  }

  issue(key) {
    const i = this.issues.get(key);
    if (!i) throw new Error(`no issue ${key}`);
    return i;
  }

  byIdOrKey(idOrKey) {
    return this.issues.get(String(idOrKey)) || [...this.issues.values()].find((i) => i.id === String(idOrKey)) || null;
  }

  /** Move an issue to a status as `by`, recording the changelog entry. */
  transition(key, statusName, by = 'u-qa', { resolution = null } = {}) {
    const issue = this.issue(key);
    const from = issue.fields.status;
    const to = this.statusOf(statusName);
    issue.fields.status = to;
    issue.fields.resolution = resolution ? { name: resolution } : null;
    const at = this.now();
    issue.fields.updated = at;
    const list = this.changelogs.get(issue.id) || [];
    list.push({ id: String(list.length + 1), author: this.person(by), created: at, items: [{ field: 'status', fieldId: 'status', from: from.id, fromString: from.name, to: to.id, toString: to.name }] });
    this.changelogs.set(issue.id, list);
    return issue;
  }

  setProperty(key, name, value) {
    this.props.set(`${key}/${name}`, clone(value));
  }

  property(key, name) {
    return clone(this.props.get(`${key}/${name}`));
  }

  /** Approval tasks RippleGuard created for an ECO. */
  approvalsOf(ecoKey) {
    return [...this.issues.values()].filter((i) => (i.fields.labels || []).includes('rippleguard-approval') && i.fields.parent?.key === ecoKey);
  }

  /** Make matching requests fail. `match` is a RegExp tested against "AS METHOD path". Returns an undo function. */
  fail(match, status = 500) {
    const rule = { match, status };
    this.failures.push(rule);
    return () => {
      this.failures = this.failures.filter((r) => r !== rule);
    };
  }

  /* ----------------------------------------------------------------- kvs */

  kvs() {
    const site = this;
    return {
      get: async (k) => {
        await tick();
        if (site.kvBroken) throw new Error('KVS unavailable');
        return clone(site.kv.get(k));
      },
      set: async (k, v, options) => {
        await tick();
        if (site.kvBroken) throw new Error('KVS unavailable');
        if (options?.keyPolicy === 'FAIL_IF_EXISTS' && site.kv.has(k)) throw Object.assign(new Error('Key already exists'), { code: 'KEY_ALREADY_EXISTS' });
        site.kv.set(k, clone(v));
      },
      delete: async (k) => {
        await tick();
        site.kv.delete(k);
      },
      query() {
        const q = { prefix: '', n: 100, c: 0 };
        const api = {
          where: (_f, cond) => ((q.prefix = cond.prefix), api),
          limit: (n) => ((q.n = n), api),
          cursor: (c) => ((q.c = Number(c)), api),
          getMany: async () => {
            await tick();
            const keys = [...site.kv.keys()].filter((k) => k.startsWith(q.prefix)).sort();
            const page = keys.slice(q.c, q.c + q.n);
            return { results: page.map((key) => ({ key, value: clone(site.kv.get(key)) })), nextCursor: q.c + q.n < keys.length ? String(q.c + q.n) : undefined };
          }
        };
        return api;
      }
    };
  }

  /* --------------------------------------------------------------- http */

  visible(issue, as) {
    return !!issue && !(as === 'user' && this.hiddenFromUser.has(issue.key));
  }

  search(jql, as) {
    const all = [...this.issues.values()].filter((i) => this.visible(i, as));
    const view = (i) => clone(this.searchOverrides.get(i.key) || i);
    let m;
    if (/labels = "rippleguard-approval"/.test(jql)) {
      m = jql.match(/parent = ([A-Z]+-\d+)/);
      return all.filter((i) => (i.fields.labels || []).includes('rippleguard-approval') && (!m || i.fields.parent?.key === m[1] || i.linkedTo === m[1])).map(view);
    }
    if ((m = jql.match(/key in \(([^)]+)\)/))) return m[1].split(',').map((k) => this.issues.get(k.trim())).filter((i) => this.visible(i, as)).map(view);
    if (/text ~/.test(jql)) {
      const phrases = [...jql.matchAll(/text ~ "\\"([^"\\]+)\\""/g)].map((x) => x[1].toUpperCase());
      const exclude = (jql.match(/key != ([A-Z]+-\d+)/) || [])[1];
      return all
        .filter((i) => i.key !== exclude && i.fields.status.statusCategory.key !== 'done')
        .filter((i) => phrases.some((p) => `${i.fields.summary} ${textOf(i.fields.description)}`.toUpperCase().includes(p)))
        .map(view);
    }
    return [];
  }

  async handle(product, as, r, init) {
    await tick();
    const url = r.value;
    const [path, query = ''] = url.split('?');
    const method = init.method;
    const body = init.body ? JSON.parse(init.body) : undefined;
    this.calls.push(`${as} ${method} ${path}`);
    const rule = this.failures.find((f) => f.match.test(`${as} ${method} ${path}`));
    if (rule) return response(rule.status, { errorMessages: [`injected ${rule.status}`] });
    return product === 'confluence' ? this.confluence(as, method, path, body, query) : this.jira(as, method, path, body, query);
  }

  jira(as, method, path, body, query) {
    let m;
    if (path === '/rest/api/3/serverInfo') return response(200, { baseUrl: SITE });
    if (path === '/rest/api/3/myself') return response(200, { accountId: as === 'app' ? 'app-user' : this.currentUser });
    if (path === '/rest/api/3/mypermissions') return response(200, { permissions: { ADMINISTER: { havePermission: this.admins.has(this.currentUser) } } });
    if (path === '/rest/api/3/search/jql') return response(200, { issues: this.search(body.jql, as) });
    if (path === '/rest/api/3/search/approximate-count') return response(200, { count: 2 });
    if (path === '/rest/api/3/issue/bulkfetch') {
      const found = body.issueIdsOrKeys.map((k) => this.byIdOrKey(k)).filter((i) => this.visible(i, as));
      return response(200, { issues: found.map(clone), issueErrors: [] });
    }
    if (path === '/rest/api/3/changelog/bulkfetch') {
      const issueChangeLogs = body.issueIdsOrKeys
        .map((k) => this.byIdOrKey(k))
        .filter(Boolean)
        .map((i) => ({ issueId: i.id, changeHistories: clone(this.changelogs.get(i.id) || []) }));
      return response(200, { issueChangeLogs });
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/properties\/([\w-]+)$/))) {
      const id = `${m[1]}/${m[2]}`;
      if (!this.issues.has(m[1])) return response(404, { errorMessages: ['Issue does not exist'] });
      if (method === 'GET') return this.props.has(id) ? response(200, { key: m[2], value: clone(this.props.get(id)) }) : response(404, { errorMessages: ['no property'] });
      this.props.set(id, clone(body));
      return response(200);
    }
    if (/\/remotelink$/.test(path)) return method === 'GET' ? response(200, []) : response(201, { id: 1 });
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/comment$/))) {
      this.comments.push({ key: m[1], body });
      return response(201, { id: String(this.comments.length) });
    }
    if (/^\/rest\/api\/3\/issue\/createmeta\/\w+\/issuetypes$/.test(path)) {
      return response(200, { issueTypes: [{ id: '10100', name: 'Task', subtask: false }, ...(this.subtasks ? [{ id: '10101', name: 'Sub-task', subtask: true }] : [])] });
    }
    if (path === '/rest/api/3/issue' && method === 'POST') {
      const f = body.fields;
      const key = `${f.project.key}-${this.nextKey++}`;
      const issue = this.addIssue({
        key,
        summary: f.summary,
        labels: f.labels || [],
        status: 'To Do',
        reporter: as === 'app' ? 'app-user' : this.currentUser,
        assignee: f.assignee?.accountId || null,
        issuetype: f.issuetype?.id === '10101' ? { name: 'Sub-task', subtask: true } : { name: 'Task', subtask: false },
        parent: f.parent?.key || null
      });
      issue.fields.description = f.description || null;
      return response(201, { id: issue.id, key });
    }
    if (path === '/rest/api/3/issueLinkType') return response(200, { issueLinkTypes: [{ name: 'Relates' }, { name: 'Blocks' }] });
    if (path === '/rest/api/3/issueLink') {
      const task = this.issues.get(body.outwardIssue.key);
      if (task) task.linkedTo = body.inwardIssue.key;
      return response(201);
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)\/changelog$/))) {
      const i = this.issues.get(m[1]);
      return i ? response(200, { values: clone(this.changelogs.get(i.id) || []), isLast: true }) : response(404);
    }
    if ((m = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/))) {
      const i = this.issues.get(m[1]);
      if (!this.visible(i, as)) return response(404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] });
      if (method === 'DELETE') {
        this.issues.delete(m[1]);
        return response(204);
      }
      if (method === 'PUT') {
        for (const op of body.update?.labels || []) if (op.add && !i.fields.labels.includes(op.add)) i.fields.labels.push(op.add);
        Object.assign(i.fields, body.fields || {});
        return response(204);
      }
      return response(200, clone(i));
    }
    if ((m = path.match(/^\/rest\/api\/3\/status\/(\w+)$/))) {
      const entry = Object.entries(STATUSES).find(([, s]) => s.id === m[1]);
      return entry ? response(200, { id: m[1], name: entry[0], statusCategory: { key: entry[1].category } }) : response(404);
    }
    if (path === '/rest/api/3/permissions/check') {
      const granted = this.projectPermissions.get(body.accountId);
      return response(200, {
        projectPermissions: body.projectPermissions.flatMap((p) =>
          p.permissions.map((permission) => {
            if (p.projects) return { permission, projects: !granted || granted.has(permission) ? p.projects : [] };
            const keys = new Map([...this.issues.values()].map((i) => [Number(i.id), i.key]));
            return { permission, issues: p.issues.filter((id) => !(body.accountId === this.currentUser && this.hiddenFromUser.has(keys.get(id)))) };
          })
        )
      });
    }
    if (path === '/rest/api/3/user') {
      const id = new URLSearchParams(query).get('accountId');
      return response(200, { accountId: id, displayName: USERS[id]?.displayName || id });
    }
    if (path === '/rest/api/3/project/ENG') return response(200, { key: 'ENG', id: '1' });
    return response(404, { message: `fake jira: no route ${method} ${path}` });
  }

  confluence(as, method, path, body, query) {
    let m;
    const readable = (id) => !(as === 'user' && this.hiddenPages.has(String(id)));
    if (path === '/wiki/rest/api/search') {
      const cql = new URLSearchParams(query).get('cql') || '';
      const ids = cql.match(/id in \(([^)]+)\)/);
      let pages = [...this.pages.values()].filter((p) => readable(p.id));
      if (ids) pages = pages.filter((p) => ids[1].split(',').map((x) => x.trim().replace(/"/g, '')).includes(p.id));
      return response(200, {
        _links: { base: `${SITE}/wiki` },
        results: pages.map((p) => ({ content: { id: p.id, type: 'page', title: p.title, space: { key: 'MFG', name: 'Manufacturing' }, version: { number: p.version.number, when: p.version.when || '2026-11-01' }, _links: { webui: p._links.webui } }, excerpt: p.body.storage.value.replace(/<[^>]+>/g, ' ') }))
      });
    }
    if ((m = path.match(/^\/wiki\/api\/v2\/pages\/(\d+)$/))) {
      const p = this.pages.get(m[1]);
      return p && readable(m[1]) ? response(200, clone(p)) : response(404);
    }
    if (path === '/wiki/api/v2/footer-comments') {
      this.comments.push({ pageId: body.pageId, body });
      return response(200, { id: String(500 + this.comments.length), version: { number: 1 } });
    }
    if (path === '/wiki/api/v2/pages' && method === 'GET') {
      const ids = (new URLSearchParams(query).get('id') || '').split(',');
      return response(200, { results: ids.filter((id) => this.pages.has(id) && readable(id)).map((id) => clone(this.pages.get(id))) });
    }
    if (path === '/wiki/api/v2/pages' && method === 'POST') {
      const id = String(900 + this.pages.size);
      this.addPage({ id, title: body.title, storage: body.body?.value || '' });
      return response(200, clone(this.pages.get(id)));
    }
    if (/^\/wiki\/api\/v2\/spaces\/9$/.test(path)) return response(200, { id: '9', key: 'MFG', name: 'Manufacturing', type: 'global' });
    if ((m = path.match(/^\/wiki\/rest\/api\/content\/(\d+)\/permission\/check$/))) {
      const hidden = body.subject?.identifier === this.currentUser && this.hiddenPages.has(m[1]);
      const readOnly = body.operation === 'update' && this.readOnlyPages.has(m[1]);
      return response(200, { hasPermission: !hidden && !readOnly });
    }
    return response(404, { message: `fake confluence: no route ${method} ${path}` });
  }
}

/** Create a fresh site and route every service call to it. */
export function installFakeSite() {
  const site = new FakeSite();
  setKvs(site.kvs(), (prefix) => ({ prefix }));
  setTransport((product, as, r, init) => site.handle(product, as, r, init));
  setGraphTransport(async () => response(200, { data: null, errors: [{ message: 'not available in tests' }] }));
  setChat(async () => ({ choices: [{ message: { content: [{ type: 'text', text: 'Test narrative.' }] } }] }));
  return site;
}

/** A realistic ECO with an affected SOP, an open supplier order and configured approvers. */
export function seedEco(site, { key = 'ENG-1', status = 'In Progress', reporter = 'u-eng' } = {}) {
  site.addIssue({
    key,
    summary: 'ECO: Replace battery connector BC-X200 with BC-Y350 on ES-300 pack',
    description: 'Current part: BC-X200\nProposed part: BC-Y350\nFootprint +1.2 mm (fit). Rating 40 A -> 60 A. Safety-critical high voltage connector.',
    labels: ['eco'],
    status,
    reporter
  });
  if (!site.issues.has('ENG-3')) {
    site.addIssue({ key: 'ENG-3', summary: 'PO-44817: 5,000 pcs BC-X200 battery connector', description: 'Quantity: 5,000 pcs of BC-X200', labels: ['supplier-order'], status: 'To Do', assignee: 'u-buyer' });
    site.addPage({ id: '101', title: 'SOP-ASM-014 Battery Pack Final Assembly', storage: '<h2>Procedure</h2><p>Crimp leads into the BC-X200 housing. High voltage: wear PPE.</p>' });
    site.addPage({ id: '102', title: 'BOM ES-300 Battery Pack Rev C', storage: '<table><tbody><tr><td><p>BC-X200</p></td><td><p>2</p></td></tr></tbody></table>' });
  }
  return site.issue(key);
}

export const APPROVERS = {
  engineering: ['u-lead'],
  quality: ['u-qa'],
  procurement: ['u-buyer'],
  safety: ['u-safety'],
  manufacturing: ['u-mfg'],
  regulatory: ['u-reg'],
  documentControl: ['u-doc']
};

export function approverConfig(extra = {}) {
  return {
    departments: Object.fromEntries(Object.entries(APPROVERS).map(([id, ids]) => [id, { approvers: ids.map((accountId) => ({ accountId, displayName: USERS[accountId].displayName })) }])),
    ...extra
  };
}

/** Sign every open approval of the ECO as its assignee. */
export function signAll(site, ecoKey, { status = 'Done', only } = {}) {
  for (const task of site.approvalsOf(ecoKey)) {
    if (task.fields.status.statusCategory.key === 'done') continue;
    if ((task.fields.labels || []).includes('rg-superseded')) continue;
    if (only && !only(task)) continue;
    site.transition(task.key, status, task.fields.assignee?.accountId || 'u-lead');
  }
}
