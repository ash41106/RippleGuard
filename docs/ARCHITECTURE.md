# RippleGuard Architecture and Contracts

This document is the single source of truth for module boundaries. The **domain layer**, the **integration layer** and the **UI** are built independently against the contracts below. If you change a contract, update this file in the same commit.

## 1. Principles
1. **Zero egress.** There are no `permissions.external`, no remotes and no third-party APIs. AI calls go through Forge LLM (`@forge/llm`) only, and every AI call has a deterministic fallback, so the app works with LLM disabled.
2. **Permission-aware.**
   - Interactive paths (UI resolvers, Rovo actions, MCP tools) call products with `api.asUser()`.
   - Paths with no user context run with `asApp()`:
     - the workflow validator
     - the queue consumer used by autopilot
   - In those paths:
     - **Results are filtered by the initiating user's permissions** before they are shown or written. Jira issues use `POST /rest/api/3/permissions/check`; Confluence pages use `POST /wiki/rest/api/content/{id}/permission/check`.
     - The validator only *reads* sub-task status. It needs to see every sub-task, whoever is transitioning the issue.
3. **Deterministic core, explainable AI on top.** Classification, risk, approvers, delay, disposition and clause mapping are pure functions with unit tests. The LLM only writes the narrative, and is an optional fallback for extracting the change intent.
4. **Works on any site.** Nothing is hardcoded to the sample data. ECOs are detected by label, issue type or summary prefix (configurable), and part numbers by a configurable regex.
5. **Fails gracefully.** A missing product (Confluence or JSM not installed), an empty Teamwork Graph result or an LLM error becomes a `warnings[]` entry. The analysis is never aborted for one of these.

## 2. Folder layout
```
manifest.yml               # all Forge modules (validated with @forge/manifest)
package.json               # backend deps + scripts (npm test = node --test test/)
src/
  index.js                 # exports every function handler named in manifest.yml
  domain/                  # PURE logic: no @forge imports, no I/O (unit-tested)
    config.js              # DEFAULT_CONFIG, mergeConfig(partial)
    extract.js             # part numbers, change intent, safety signals, doc kind, FFF hints
    classify.js            # Class I/II + change category
    approvals.js           # required departments + reasons
    risk.js                # explainable 0-100 risk score
    delay.js               # estimated delay + critical path
    disposition.js         # inventory disposition + effectivity advice
    compliance.js          # clause mapping (ISO 9001/13485, QMSR, AS9100, IATF)
    redline.js             # SOP redline (old vs new spec) storage-format HTML
    ledger.js              # SHA-256 hash-chained, tamper-evident audit events
    graph.js               # nodes/edges for the blast-radius graph
    narrative.js           # template narrative + LLM prompt builder
    adf.js                 # ADF <-> text helpers, ADF builders
    report.js              # Confluence storage-format audit report builder
    index.js               # re-exports everything
  services/                # I/O: Jira, Confluence, TWG, KVS, LLM
    http.js                # product request wrapper (asUser/asApp), JSON, errors, retries
    jira.js                # search (JQL), issues, subtasks, links, comments, properties, permissions
    confluence.js          # CQL search, page get/create, footer comments, permission check
    jsm.js                 # service desks, request types, create request
    teamworkGraph.js       # requestTeamworkGraph curated queries (defensive)
    storage.js             # KVS repositories: config, analyses, holds, ledger, sample manifest
    llm.js                 # Forge LLM wrapper with timeout + fallback
    analysis.js            # ORCHESTRATOR: gather -> domain -> persist (runAnalysis, simulate)
    approvalsService.js    # create/reuse approval sub-tasks, gate evaluation
    redlineService.js      # post redlines to affected SOPs
    reportService.js       # publish Confluence audit report
    seeder.js              # load / reset sample data
    ecoProfile.js          # read/write ECO profile (issue entity property) + inference
  handlers/
    resolvers.js           # Custom UI resolver definitions
    actions.js             # Rovo actions / MCP tools
    validator.js           # jira:workflowValidator
    autopilot.js           # product trigger + queue consumer
resources/agent/prompt.md  # Rovo agent system prompt
skills/eco-impact-triage/SKILL.md
static/ui/                 # one Vite+React package, two builds
  src/shared/              # api client, components, graph, theme
  src/issue-panel/         # Impact Radar panel
  src/global-page/         # Simulator, Portfolio, Ledger, Settings, Sample data
  build/issue-panel/       # forge resource "issue-panel"
  build/global-page/       # forge resource "global-page"
test/                      # node:test unit tests for src/domain
docs/                      # architecture, research, demo script
```

**Module system:** ES modules (`import`/`export`) in `.js` files with no `"type"` field. Forge bundles them, and Node ≥22.12 detects ESM syntax, so `node --test` also works. In `src/domain` use only `node:crypto` (it is available in the Forge runtime).

## 3. Core data shapes

### EcoProfile
Stored as Jira issue property `rippleguard-eco`. When it is absent, it is inferred from the summary and description.
```js
{
  ecoKey: 'ENG-42' | null,
  title: string,
  currentPart: string | null,        // e.g. 'BC-X200'
  proposedPart: string | null,       // e.g. 'BC-Y350'
  additionalParts: string[],
  description: string,               // plain text
  productLine: string | null,        // e.g. 'ES-300 Scooter'
  changeType: 'design'|'material'|'supplier'|'process'|'documentation'|'labeling'|'software',
  fff: { form: boolean, fit: boolean, function: boolean },
  interchangeable: boolean | null,   // null = unknown
  safetyCritical: boolean,
  regulated: boolean,
  regulatoryFrameworks: string[],    // subset of ['ISO9001','ISO13485','QMSR','AS9100','IATF16949']
  effectivity: { type: 'immediate'|'date'|'serial'|'lot'|'use-up', value: string | null },
  inventory: [{ location: 'stores'|'wip'|'finished-goods'|'supplier'|'field', qty: number }],
  reason: string,
  source: 'profile'|'inferred'
}
```

### Impacts (gathered by services, consumed by domain)
```js
{
  documents: [{ id, title, url, spaceKey, spaceName,
    docKind: 'sop'|'work-instruction'|'bom'|'test-procedure'|'spec'|'drawing'|'other',
    matches: [{ part, snippet }],            // where the part number appears
    safetySignals: string[],                 // e.g. ['high voltage','torque']
    ownerAccountId, ownerName, lastModified, version,
    source: 'cql'|'teamwork-graph'|'remote-link'|'linked-page', depth: 1|2 }],
  tickets: [{ key, id, url, summary, status, statusCategory: 'new'|'indeterminate'|'done',
    kind: 'supplier-order'|'jsm-request'|'work-item', projectKey,
    assigneeAccountId, assigneeName, dueDate, matches: [{ part }], source }],
  conflicts: [{ key, url, summary, status, sharedParts: string[] }],   // other open ECOs on the same part
  people: [{ accountId, displayName, roles: string[], source }]      // SOP owners, ticket assignees, configured approvers
}
```

### Analysis
Stored in KVS as `analysis:{ecoKey}`. Simulations are not stored.
```js
{
  id, ecoKey, createdAt, initiatorAccountId, mode: 'analysis'|'simulation',
  profile: EcoProfile,
  parts: { current, proposed, all: string[] },
  classification: { changeClass: 'I'|'II', category, requalification: string[] /* 'FAI','PPAP','Validation' */, rationale: string[] },
  impacts: Impacts,
  departments: [{ id, label, required: boolean, reason: string,
                  approver: { accountId, displayName, source } | null, leadDays }],
  risk: { score: 0-100, band: 'low'|'medium'|'high'|'critical', factors: [{ id, label, points, detail }] },
  delay: { days, criticalPath: [{ step, days }], parallel: [{ step, days }] },
  disposition: { effectivity: { type, value, advice }, items: [{ location, qty, recommendation: 'use-as-is'|'rework'|'scrap'|'return-to-vendor'|'use-up', rationale }] },
  compliance: [{ framework, clause, title, obligation, evidence: string[], status: 'met'|'pending' }],
  narrative: string, narrativeSource: 'llm'|'template',
  graph: { nodes: [{ id, type: 'eco'|'part'|'document'|'ticket'|'approver'|'conflict', label, sublabel, color: 'red'|'yellow'|'blue'|'purple'|'gray'|'green', url|null, severity: 0-1, meta: {} }],
           edges: [{ source, target, label }] },
  sources: { teamworkGraph: { status: 'ok'|'empty'|'error'|'skipped', count, detail }, cql: { count }, jql: { count }, jsm: { count } },
  warnings: string[],
  revision: { id, number, snapshot, fingerprint },   // see section 6 (revisions)
  restricted: { documents, tickets, conflicts } | null   // only in viewer-redacted copies (section 6c)
}
```
**Graph node colours:**
| Colour | Meaning |
|---|---|
| `red` | affected Confluence document (SOP, WI, BOM, test) |
| `yellow` | open supplier / JSM / work ticket |
| `blue` | required human approver |
| `purple` | conflicting ECO |
| `gray` | part |
| `green` | the ECO itself (centre) |

### Ledger event
KVS key `ledger:{ecoKey}:{seq padded 6}` plus head pointer `ledgerhead:{ecoKey}`.
```js
{ ecoKey, seq, ts /* ISO */, type, actorAccountId, summary, data: {}, prevHash, hash }
```
Event types:
- `ECO_ANALYZED`
- `APPROVALS_CREATED`
- `APPROVAL_COMPLETED`
- `REDLINES_POSTED`
- `GATE_BLOCKED`
- `GATE_PASSED`
- `REPORT_PUBLISHED`
- `PROFILE_UPDATED`
- `SIMULATION_CONVERTED`
- `APPROVAL_REJECTED`
- `APPROVALS_SUPERSEDED`
- `ECO_RELEASED`
- `ECO_REOPENED`

`APPROVAL_COMPLETED` / `APPROVAL_REJECTED` name the signer as the actor and are written once per decision (marker `approvaldecision:{KEY}:{task|state|signedAt}`).

`hash = sha256(prevHash + canonicalJSON({ecoKey,seq,ts,type,actorAccountId,summary,data}))`. The genesis `prevHash` is `'0'.repeat(64)`.

### Part hold
KVS key `hold:{PARTNORM}:{ecoKey}`, where `PARTNORM` is the part in upper case with non-alphanumerics mapped to `_`.
```js
{ part, ecoKey, ecoSummary, ecoUrl, status, riskScore, riskBand, proposedPart, pendingApprovals: string[], updatedAt, active: boolean }
```

### Config
KVS key `config`, merged over `DEFAULT_CONFIG`.
```js
{
  partNumberPattern: '\\b[A-Z]{1,5}-?[A-Z]?\\d{2,6}[A-Z]?(?:-[A-Z0-9]{1,4})?\\b',
  ecoDetection: { labels: ['eco','rippleguard'], issueTypeNames: ['ECO','Engineering Change','Change Order','ECR'], summaryPrefixes: ['ECO','ECR'] },
  autopilotLabel: 'rippleguard',
  gatedStatuses: ['Ready for Production','Released','Done','Closed','Implemented'],
  requireAnalysisBeforeRelease: true,
  departments: {
    engineering:      { label: 'Design Engineering',        approvers: [], leadDays: 2 },
    quality:          { label: 'Quality',                   approvers: [], leadDays: 3 },
    procurement:      { label: 'Procurement',               approvers: [], leadDays: 5 },
    safety:           { label: 'Safety',                    approvers: [], leadDays: 4 },
    manufacturing:    { label: 'Manufacturing Engineering', approvers: [], leadDays: 3 },
    regulatory:       { label: 'Regulatory Affairs',        approvers: [], leadDays: 10 },
    documentControl:  { label: 'Document Control',          approvers: [], leadDays: 2 }
  },
  frameworks: ['ISO9001'],
  ai: { narratives: true, model: 'claude-haiku-5-5' },
  approvalLabel: 'rippleguard-approval',
  gateDoneCategory: true,           // gate every transition into a Done-category status
  approvalPolicy: {
    independentApprover: true,      // the ECO reporter / creator may not sign
    assigneeMustSign: true,         // only the assignee or a configured approver of the department may sign
    requireHuman: true,             // app / automation accounts cannot sign
    rejectionPattern: '…'           // regex (case-insensitive) for rejection statuses / resolutions
  }
}
```
`approvers` is a list of `{ accountId, displayName }`.

## 4. Domain function contracts (`src/domain`)
| Function | Signature | Notes |
|---|---|---|
| `mergeConfig` | `(partial) → Config` | deep merge over DEFAULT_CONFIG |
| `extractParts` | `(text, pattern?) → string[]` | unique, uppercase-normalised, order of appearance; ignores ISO/IEC/ECO keys like `ISO-9001`, `ENG-42` that look like Jira keys? — see note below |
| `parseChangeIntent` | `(text, pattern?) → { currentPart, proposedPart, verb }` | understands "replace X with Y", "X -> Y", "X to Y", "Current part: X / Proposed part: Y", "from X to Y", "supersede X by Y" |
| `detectSafetySignals` | `(text) → string[]` | high voltage, lithium/battery, torque, ESD, flammab*, crimp/pull test, CTQ/critical-to-quality, safety-critical, UL/IEC 62133, thermal runaway, PPE, lockout |
| `detectFffHints` | `(text) → {form,fit,function}` | dimension/footprint/pinout → form/fit; rating/current/voltage/material/performance → function |
| `classifyDocKind` | `(title, labels?) → docKind` | SOP-, WI-, BOM, "Assembly", "Test", "Spec", "Drawing" |
| `inferProfile` | `({ key, summary, description, labels }, config) → EcoProfile` | the fallback when no stored profile exists |
| `classifyChange` | `(profile, impacts) → classification` | Class I if any FFF, non-interchangeable, safety-critical, or regulated+function; requalification: FAI when FFF or process/supplier; PPAP when IATF16949 in frameworks and (design/process/supplier); Validation when regulated (ISO13485/QMSR) and function |
| `determineDepartments` | `(profile, classification, impacts, config) → departments[]` | approver chosen in this order: configured dept approver with lowest open workload → doc owner (quality/documentControl) → ticket assignee (procurement) → null. Uses `impacts.people`. |
| `scoreRisk` | `(profile, classification, impacts) → risk` | factors capped, total clamped 0–100; bands: <25 low, <50 medium, <75 high, else critical |
| `estimateDelay` | `(classification, departments, impacts) → delay` | approvals run in parallel (max leadDays) + SOP revision (1d per SOP, max 5) + supplier requal (FAI 7d / PPAP 10d) + regulatory validation (10d) on the critical path |
| `recommendDisposition` | `(profile, classification, risk) → disposition` | interchangeable & low risk → use-up/use-as-is; non-interchangeable → scrap or RTV (supplier stock) / rework (WIP); safety-critical → scrap + field retrofit advice |
| `mapCompliance` | `(profile, classification, evidence) → compliance[]` | `evidence = { analyzed, approvalsCreated, approvalsComplete, redlinesPosted, reportPublished }` |
| `buildRedline` | `({ storageBody, currentPart, proposedPart, ecoKey, ecoUrl, pageTitle }) → { html, changes:[{before, after}], count }` | finds the paragraphs/table rows that contain currentPart, renders before (strikethrough, red) and after (green) as storage-format XHTML for a footer comment |
| `createLedgerEvent` | `(prevEvent|null, { ecoKey, type, actorAccountId, summary, data }, ts?) → event` | |
| `verifyLedger` | `(events) → { valid, count, brokenAt: seq|null, headHash }` | |
| `buildGraph` | `(analysisLike) → { nodes, edges }` | |
| `templateNarrative` | `(analysis) → string` | 3–6 sentences |
| `buildNarrativeMessages` | `(analysis) → messages[]` | for `@forge/llm chat` |
| `adfToText` | `(adf) → string` | |
| `textToAdf` | `(text) → adf` | |
| `adf` | object | builders: `doc, p, h, bullets, table, link, strong, panel` |
| `buildAuditReport` | `({ analysis, ledger, verification, approvals, siteUrl }) → { title, storageBody }` | Confluence storage-format XHTML |

Note on `extractParts`: exclude tokens that match the ECO's own issue key, standard references (`ISO`, `IEC`, `UL`, `AS`, `IATF`, `EN`, `IPC` followed by digits) and Jira keys that appear in `excludeKeys`. The signature is `extractParts(text, pattern?, excludeKeys = [])`.

## 5. Resolver contract (UI → backend), `invoke(name, payload)`
Every resolver returns `{ ok: true, data }` or `{ ok: false, error: { code, message } }`.

| name | payload | data |
|---|---|---|
| `panel.getState` | `{}` (issue from context) | `{ issueKey, isEco, profile, analysis (viewer-redacted, section 6c), gate, approvals, ledgerSummary: { count, valid, headHash, brokenAt, lastEvent, anchor: { seq, hash, ts } | null, reason }, viewer: { accountId, isAuthor }, config: { frameworks, departments, gatedStatuses, gateDoneCategory, approvalPolicy }, capabilities: { confluence, jsm, llm, teamworkGraph } }` |
| `panel.saveProfile` | `{ profile }` | `{ profile, analysisStale }` |
| `panel.runAnalysis` | `{}` | `{ analysis, gate }` |
| `panel.createApprovals` | `{}` | `{ created: Approval[], existing: Approval[], superseded: Approval[], gate, warnings }`; refuses when the ECO changed since the analysis |
| `panel.postRedlines` | `{ pageIds?: string[] }` | `{ posted: [{ pageId, title, url, commentId, changes }], skipped: [{ pageId, title, reason }] }`; pages the user can't see are skipped with title `Restricted page` |
| `panel.publishReport` | `{ spaceId? }` | `{ pageId, url, title }` |
| `panel.getLedger` | `{}` | `{ events, verification }` |
| `page.getDashboard` | `{}` | `{ ecos: [{ key, url, summary, status, riskScore, riskBand, pendingApprovals, gate: 'blocked'|'ready'|'unknown', released, updatedAt, parts }], holds: Hold[] (reconciled), stats: { activeEcos, blocked, avgRisk, partsOnHold } }`. `gate` is the last recorded evaluation (kept current by the trigger), evaluated live for a few ECOs without one |
| `page.simulate` | `{ currentPart, proposedPart, description, productLine, changeType, fff, interchangeable, safetyCritical, regulated }` | `Analysis` (mode `'simulation'`) |
| `page.convertToEco` | `{ simulation, projectKey, issueTypeId }` | `{ issueKey, url }` |
| `page.getProjects` | `{}` | `[{ id, key, name, issueTypes: [{ id, name, subtask }] }]` |
| `page.getSpaces` | `{}` | `[{ id, key, name }]` |
| `page.getServiceDesks` | `{}` | `[{ id, projectKey, projectName }]` |
| `page.getConfig` | `{}` | `{ config, isAdmin }` |
| `page.saveConfig` | `{ config }` | `{ config }` (Jira admins only) |
| `page.searchUsers` | `{ query }` | `[{ accountId, displayName, avatarUrl }]` |
| `page.seedSample` | `{ projectKey, spaceId, serviceDeskId? }` | `{ created: { pages, tickets, ecos }, ecoKey, ecoUrl, warnings }`. Jira admins only (`FORBIDDEN` otherwise) |
| `page.resetSample` | `{}` | `{ deleted: { pages, issues }, kept: { pages, issues }, warnings }`. Jira admins or the user who seeded. RippleGuard data for an issue is removed only once the issue itself is deleted |
| `page.getSampleStatus` | `{}` | `{ seeded, manifest, canManage, isAdmin }` |
| `page.getLedger` | `{ ecoKey }` | `{ events, verification }` |
| `page.diagnostics` | `{}` | `{ jira, confluence, jsm, teamworkGraph, llm, storage }`, each `{ status: 'ok'|'warn'|'error', detail }` |

**Approval**
```js
{
  key, id, url, department, departmentLabel,
  assignee: { accountId, displayName } | null,
  status, statusCategory: 'new'|'indeterminate'|'done', resolution: string | null,
  done: boolean,                 // status category is Done. NOT the same as approved.
  revision: string | null,       // ECO revision id the approval was created for (creation record)
  current: boolean,              // bound to the ECO's current revision and not superseded
  superseded: boolean,
  genuine: boolean,              // RippleGuard created it (has a creation record)
  state: 'pending'|'approved'|'rejected'|'invalid'|'stale',
  stateReason: string | null,    // why it is rejected / invalid / stale
  signedBy: { accountId, displayName, accountType } | null,  // who moved it into its done status
  signedAt: string | null,
  linked: boolean                // linked fallback task instead of a sub-task
}
```

**Gate**
```js
{
  state: 'ready'|'blocked'|'not-eco',
  reasons: string[],             // every blocking reason, one sentence each
  warnings: string[],            // non-blocking (conflicting ECOs, superseded tasks still open)
  pending: Approval[],           // current-revision approvals that are not approved (pending, rejected, invalid)
  approvals: Approval[],         // all approvals, including stale ones (UI groups by `current`)
  revision: { id, number } | null,          // analysed revision
  changes: [{ field, label, from, to }],    // ECO edits since the analysed revision; non-empty blocks
  checks: [{ id, label, ok, detail, blocking? }], // analysis, revision, approvals, independence, conflicts (blocking: false)
  currentRevision: { id }, conflictCount: number  // service-level extras (not sent to the panel)
}
```

## 6. Approval sub-tasks and the gate
**Trust model.** Labels are only hints: anyone who can edit an issue can copy them. RippleGuard records every approval it creates in KVS (`approvalidx:{issueId}` = `{ ecoKey, key, department, revision, superseded }`, plus `approvalIds` on `eco:{KEY}`). Only recorded tasks count, and the record, not the labels, says which ECO, department and revision a task belongs to. A task that merely carries the labels is listed as `invalid` and ignored. Task status is re-read with the bulk-fetch API (never trusted from the search index). A recorded task that exists but can't be read blocks.

**Sub-task fields**
- Summary: `[RippleGuard] {Department} approval: {ECOKEY}` (`… (rev {n})` from revision 2 on).
- Labels: `rippleguard-approval`, `rg-dept-{deptId}` and `rg-rev-{revisionId}`. Superseded tasks also get `rg-superseded`.
- Assignee: the selected approver. Routing never picks the ECO's reporter when `approvalPolicy.independentApprover` is on.
- Description (ADF): the reason, a checklist, and a link back to the ECO.
- If the project has no sub-task issue type, fall back to a Task linked with "relates to" (or "Blocks"), carrying the same labels.

**Revisions.** `changeRevision(profile)` (`src/domain/fingerprint.js`) hashes everything in the profile that drives classification, routing, risk and disposition: parts, change type, form/fit/function, interchangeability, safety, regulation, frameworks, effectivity type, and the ratings and dimensions stated in the text (`specs`). Other wording, title and inventory counts are excluded. Each analysis stores `analysis.revision = { id, number, snapshot, fingerprint }`, computed from the profile *as stored or inferred*, before any AI fill-in, so that the gate can recompute it deterministically. Approvals are bound to the revision they were created for. Editing the ECO afterwards changes the revision, so earlier sign-offs become `stale` (revisions from a version without `specs` are compared without it, so an app update alone never voids a sign-off); `createApprovals` then creates fresh approvals for the new revision and labels the old ones `rg-superseded`.

**Approval states** (`assessApproval`, `src/domain/approvalPolicy.js`), in order of precedence:
1. `stale`: superseded, or bound to another revision.
2. `pending`: not in a done-category status.
3. `rejected`: the status or resolution name matches `approvalPolicy.rejectionPattern` (Rejected, Declined, Won't Do, Cancelled, Duplicate…).
4. `invalid`: the sign-off is not acceptable. The signer is the person who moved the task into its done status, read from the issue changelog. It is invalid when the signer can't be determined, is an app or automation account (`requireHuman`), is the ECO's reporter or creator (`independentApprover`), or is neither the assignee nor a configured approver of the department (`assigneeMustSign`).
5. `approved`.

**The validator gates a transition when:**
1. The target status is in `config.gatedStatuses` (case-insensitive), or it is in the Done category and `gateDoneCategory` is on. If the target status can't be read, the gate is evaluated anyway.
2. The issue is an ECO: detected, or it has a stored analysis or profile.

**A gated transition is blocked when any of these hold:**
- there is no analysis and `requireAnalysisBeforeRelease` is set;
- the ECO changed since the analysed revision (`gate.changes` lists the fields);
- a required department has no approval for the current revision;
- an approval of the current revision is pending, rejected or invalid;
- an active conflicting ECO exists. This is a warning only and does not block.

**Failure policy.** An unexpected error or timeout fails *open* for issues RippleGuard doesn't track. For a tracked ECO it fails *closed*, unless the last stored gate evaluation (`gatestate:{KEY}`) was `ready` for the same revision. When KVS itself is down, Jira decides: an issue that looks like an ECO, or carries RippleGuard's issue properties, is blocked on the default gated statuses. Custom gated statuses and ECO rules live in KVS, so they don't apply during such an outage. If Jira doesn't answer either, the transition is allowed.

The error message lists each blocking reason.

## 6a. Holds lifecycle
- `runAnalysis` writes `hold:{PART}:{KEY}` for the current and additional parts. It also writes `eco:{KEY}` = `{ ecoId, parts, revisionId, revisionNumber, revisions, approvalIds, active, statusCategory }`, a small index the trigger reads. Parts removed from the ECO get `inactiveReason: 'removed'`.
- **Release.** When the ECO moves into a Done-category status (including cancellation), the trigger sets `active: false, inactiveReason: 'released'` and logs `ECO_RELEASED` once. Reopening reactivates the hold and logs `ECO_REOPENED`. Deleting the ECO releases its holds (`inactiveReason: 'deleted'`).
- **Reconciliation.** Every hold read path (`check-change-impact`, `list-active-eco-holds`, `page.getDashboard`) re-checks the live status of the controlling ECOs as the app and persists any transition, so a missed event can't leave a stale hold. Fail safe: when an ECO's status can't be established (error, or the app can't see it) its hold is kept as stored and returned with `verified: false`.

## 6b. Ledger integrity
- **Atomic append.** An event row is written with `keyPolicy: 'FAIL_IF_EXISTS'`. On a conflict the writer reads the occupying event, chains from it and retries, so concurrent writers never overwrite each other.
- **Anchor.** After each append, the app writes the ECO's Jira issue property `rippleguard-ledger` = `{ seq, hash, ts }`; it only ever moves forward. Verification fails ("truncated or rewritten") when the anchored `(seq, hash)` is missing from the stored chain or differs from it.

## 6c. Viewer redaction
A stored analysis was gathered with the permissions of whoever ran it. `panel.getState` and `publishReport` therefore re-check, as the current user, which documents, tickets and conflicting ECOs that user can see; on error they fail closed. Hidden items are removed. The graph, people and narrative are rebuilt from what remains, and `analysis.restricted = { documents, tickets, conflicts }` reports the hidden counts. The risk score is kept and still includes the hidden items.

## 7. Product events and autopilot
The trigger (issue created / updated / deleted, `ignoreSelf`) first keeps RippleGuard current:
- an approval task changes → the ECO's gate is re-evaluated as the app, and new decisions are logged with their signer;
- a tracked ECO changes status → holds are released or reactivated (section 6a);
- a tracked ECO's summary, description, labels or type change → a cached `ready` gate state is invalidated;
- an issue is deleted → its holds are released (an approval: the ECO is re-evaluated).

**Autopilot ("assign to @RippleGuard").** If the issue is an ECO and the `rippleguard` label was *just added* (or it was created with it), the trigger pushes `{ issueKey, accountId }` to the `rippleguard-pipeline` queue. The consumer runs `runAnalysis`, then `createApprovals` (only if the initiating user may create work items), then `postRedlines` (only pages they may edit), then posts a summary comment (only if they may comment). It runs as the app, filtered to the initiating user's permissions; the comment states counts rather than titles, because everyone who can see the ECO can read it.

Loop safety: self-generated events are filtered out, approval sub-tasks never trigger the autopilot, and events whose actor is the app are ignored.

## 8. UI design language
- Atlassian Design System look, using CSS variables `var(--ds-*)` with fallbacks.
- Call `view.theme.enable()` for dark mode.
- No external fonts or CDNs. Everything is bundled.
- The graph is a custom SVG force layout (d3-force bundled): zoom and pan, hover tooltips, click opens the node via `router.open(url)`, and a legend.
- Empty, loading and error states are designed for every screen.
