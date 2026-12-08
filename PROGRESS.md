# RippleGuard: Progress & Handover

> This is the living handover log; read it first, then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), which holds the contracts.
>
> **Hackathon:** Atlassian Codegeist 2026. **Track:** *Apps for Specialized Industries* (Manufacturing & Hardware). **Deadline:** Dec 22, 2026, 12:00 PT.
>
> **Bonus prizes targeted:**
> - Rovo Agent (`rovo:agent` + `rovo:skill` + 8 actions)
> - Atlassian MCP (`rovo:mcp`, 4 tools)
> - Teamwork Graph (`requestTeamworkGraph`)
> - Marketplace (not done yet)

## Status at a glance
| Area | Status | Where |
|---|---|---|
| Research: Forge APIs, competitors, domain | ✅ Done | `docs/research/` |
| `manifest.yml` | ✅ Validated with Atlassian's `@forge/manifest` validator; all 25 scopes checked against the scope registry | `manifest.yml` |
| Architecture & contracts | ✅ Done | `docs/ARCHITECTURE.md` |
| Domain engine | ✅ Done; 89 unit + integration tests passing | `src/domain`, `test/` |
| Integration layer | ✅ Done; `npm run smoke` passes against a mocked Forge runtime | `src/services`, `src/handlers` |
| Custom UI: issue panel + global page | ✅ Done; builds cleanly, light/dark, narrow widths | `static/ui` |
| Backend correctness review | ✅ Done, 6 runtime bugs fixed (see log) | — |
| README, screenshots, GIFs, diagrams | ✅ Done | `README.md`, `docs/assets/` |
| Demo video script | ✅ Done | `docs/DEMO_SCRIPT.md` |
| App registered (`forge register`), `app.rovo` block added, `forge lint` clean | ✅ Done 2026-12-09 | `manifest.yml` |
| **Deploy to a real site + live end-to-end test** | ⏳ **NEXT** (`npm run deploy`, then `forge install`) | see Handover |
| Record the demo video, YouTube upload, Devpost form | ⏳ Pending | — |
| Marketplace listing submission (bonus) | ⏳ Pending | — |

## What exists (feature inventory)

**Issue panel ("RippleGuard Impact Radar")**
- Tabs: Radar (force graph with ripple animation), Risk (explainable factors, class, delay critical path), Approvals & Gate, Disposition & Effectivity, Compliance & Audit (clause matrix + hash-chain ledger), and an editable ECO Profile.
- Actions: Run analysis, Create approvals, Post SOP redlines, Publish audit report.

**Global page**
- Portfolio
- What-If Simulator, with "Convert to official ECO"
- Part Hold Lookup
- Audit Ledger
- Settings (admin): departments and approvers, gated statuses, part regex tester, ECO detection, frameworks, AI toggle
- Sample Data: 1-click seed, reset and diagnostics

**Rovo**
- `@RippleGuard` agent with an external prompt in `resources/agent/prompt.md`.
- Skill `eco-impact-triage`.
- 8 actions; 4 of them are exposed through `rovo:mcp`.

**Hard gate:** `jira:workflowValidator`, function-based, asApp, never throws.

**Autopilot**
- Adding the `rippleguard` label fires the trigger, which pushes to the `rippleguard-pipeline` queue.
- The consumer (900 s) runs: analysis, then approvals, then redlines, then a summary comment.
- Results are permission-filtered for the initiating user.

**Storage (KVS)**
| Key | Holds |
|---|---|
| `config` | settings |
| `analysis:{KEY}` | stored analysis |
| `hold:{PART}:{KEY}` | part holds |
| `ledger:{KEY}:{seq}` + `ledgerhead:{KEY}` | SHA-256 chain |
| `sample:manifest` | sample-data inventory |
| `redlines:{KEY}` | redline bookkeeping |

## Log

### 2026-12-05, Step 1: foundation
- Researched the current Forge platform, verified against the CLI's bundled JSON schema and the SDK typings rather than blog posts.
- **Key decisions (and why):**
  1. **No `rovo:agentConnector`.** It requires a self-hosted A2A server, which would break zero egress. "Assign to @RippleGuard" uses the native `rovo:agent`, the `rippleguard` label, a trigger, a queue and the full pipeline. Admins can also enable the agent's *Work item* surface where Rovo allows it.
  2. **The action module key is `action`**, not `rovo:action`. `rovo:mcp` exposes 4 read-only GET actions as MCP tools; write actions stay agent-only.
  3. **No `app.rovo` block.** It is documented, but missing from the CLI 16 manifest schema, so adding it fails validation. Add it once the schema accepts it; it becomes **mandatory for `rovo:mcp`/`rovo:skill` apps from Jan 5, 2027**. Planned values: `tag: ripplegd`, `description: "ECO impact radar for hardware change control"`, `keywords: [eco, change-impact, manufacturing]`.
  4. **Scope impersonation is not available.** The schema says `allowImpersonation` is "not yet supported". Background paths run as the app and **filter results by the initiating user's permissions**: Jira `permissions/check`, falling back to per-issue `user/permission/search`, failing closed; and Confluence `content/{id}/permission/check`.
  5. **Teamwork Graph uses curated queries only**, because raw Cypher is blocked for new apps. They are parsed defensively, and an empty result or error becomes a warning.
- **Validator lessons:**
  - function keys must be ≤ 23 characters;
  - action descriptions must be ≤ 255 characters;
  - a YAML scalar containing ": " must be quoted;
  - SKILL.md `allowed-tools` must be a space-delimited string.

### 2026-12-05, Step 2: parallel build (3 builder agents against the contract)
- **Domain engine:**
  - FFF / Class I-II classification
  - requalification (FAI / PPAP / validation)
  - explainable risk
  - approver routing with workload balancing
  - delay critical path
  - disposition and effectivity
  - clause matrix (ISO 9001/13485, QMSR, AS9100, IATF)
  - SOP redline builder
  - hash-chained ledger
  - graph builder
  - narrative
  - ADF helpers
  - Confluence audit report
- **Integration:**
  - services for Jira, Confluence, JSM, TWG, KVS and LLM
  - orchestrator with a 21 s budget
  - approvals and gate
  - redlines (idempotent per page version)
  - report with remote link
  - seeder and reset
  - all resolvers, actions, the validator and autopilot
- **UI:**
  - Vite + React 18, two builds
  - a mock backend for local development (`npm run dev`, `?scenario=`, `?theme=`)
  - custom d3-force graph
- **Integration fixes made after the build:**
  - `issueSummary` added to `panel.getState`.
  - Seed-result counts rendered correctly (the backend returns arrays).
  - The part regex now accepts letter-suffixed part numbers (`TRM-08A`), with a regression test.

### 2026-12-06, Step 8: fifth strict-tester round (70/100) remediation
- Extraction: two-segment P/N and REF numbers, Boeing 65B12345-1, TI SN74... parts, Littelfuse 0451005.MRL; lot/serial numbers, ASTM/JESD references and heat-treat codes are not parts.
- ReDoS guard now also applied in mergeConfig (stored configs). README documents what revision binding covers. 89 tests.

### 2026-12-06, Step 7: fourth strict-tester round (69/100) remediation
- Gate: the approval label can no longer exempt an ECO (only a task RippleGuard created is exempt).
- Redaction: hidden-order unit totals and workload counts are scrubbed.
- Extraction: dates, package names and reference designators ignored; AN/NAS/MS fasteners, 1-480424-0 connectors and suffixed ICs (74HC595PW) recognised.
- Ledger: a chain with no anchor at all is reported as unanchored. README: untracked-ECO limitation. 88 tests.

### 2026-12-06, Step 6: third strict-tester round (74/100) remediation
- Extraction: digit-leading parts (1N4148, 74HC595), context-labelled numeric P/N, flight/life-critical, negation for every safety signal.
- Ledger: KVS anchor is authoritative; a forged Jira anchor property only warns and is restored on the next event.
- Config: cannot disable the gate; rejection pattern ReDoS-checked; alternation-based ReDoS caught.
- Gate: release-like Done statuses are never exempted as rejections. Redaction: people roles scrubbed, more fields scrubbed.
- README: known-limitations section. Tests: 86 passing.

### 2026-12-06, Step 5: second strict-tester round (70/100) remediation
- **Gate:** the signer's assignee comes from the creation record, so reassigning a task to yourself no longer qualifies. With no designated approvers one person can't sign several departments.
- **Config validation:** rejection pattern must match Rejected/Declined and not Done/Approved/Closed; part-number patterns with nested quantifiers (ReDoS) or over 600 characters are refused.
- **Extraction:** a drop-in replacement no longer hides a rating change; negated "safety-critical" is ignored; interface prefixes (USB, RS, CAN, I2C...) are not part numbers.
- **Ledger:** second KVS anchor plus an `unverified` flag; gate-event dedupe is atomic; a remembered "ready" is trusted for 10 minutes only.
- **Redaction:** hidden items scrubbed from the narrative and quantities.
- **Docs and UI:** README test count (83), approval policy and solo-evaluator guidance, demo setup note, "proposed replacement" hold wording, ledger-unverified lozenge in the panel header, narrow-width (360px) CSS.
- Tests: 83 passing, smoke OK, UI build OK. Still open: numeric P/N and ref-designator extraction, people roles in redaction.

### 2026-12-06, Step 4: strict-tester remediation (gate trust model v2)
A strict test scored the app 54/100. Fixed in this step (all covered by `test/integration.test.js`, which runs the real services against an in-memory Jira/Confluence/KVS in `test/helpers/fakeForge.js`):
- **Gate trust model.** Approvals are bound to the ECO revision (fingerprint of the material profile fields), recorded in KVS at creation (labels alone never count), re-read directly (not from the search index), and judged by who signed: rejected statuses/resolutions block; the ECO author, a non-assignee, or an automation account does not count.
- **Edits after sign-off.** Changing the ECO makes earlier sign-offs stale; `createApprovals` refuses until the analysis is re-run, then supersedes the old tasks.
- **Validator.** Gates Done-category statuses as well as named ones (cancellation excepted), evaluates when the target is unreadable, and fails closed for tracked ECOs unless the last gate state was ready for the same revision.
- **Holds lifecycle.** Release / reopen / delete handled by the trigger plus read-path reconciliation (fail safe when status can't be checked).
- **Ledger.** Atomic append (FAIL_IF_EXISTS) so concurrent writers keep every event; head anchored in a Jira issue property to detect tail truncation.
- **Visibility.** Viewer redaction of the stored analysis, report and redlines (fail closed); autopilot checks the requester's create/comment/edit permissions; its comment states counts, not titles.
- **Sample data.** Admin-only seeding; reset deletes RippleGuard data only for items that were really deleted.
- **Extraction.** New part-number pattern (SCR-M3-08, STM32F103C8T6, 100-12345-01, CM-21700-13S4P, 6205-2RS) and interface names no longer read as parts.
Still open: re-score with a fresh strict tester, UI mock scenarios for the new states, `npm audit` for the UI, and a live deploy (needs the owner's `forge login`).

### 2026-12-05, Step 3: hardening review
- Fixed:
  - **MCP hold details could leak** when the visibility check failed. Visibility now fails closed.
  - **The asApp fallback never fired** for `NeedsAuthenticationError`.
  - **Missing actor id** in actions; there is now a fallback chain.
  - **Three timeout overruns:** TWG enrichment, workload counts, and the burst of user-name lookups.
  - **The ledger read could fail the whole panel**; it now degrades.
  - Part keys capped at 120 characters for the KVS key limit.
- Added a per-issue permission fallback when the bulk `permissions/check` is refused.

## Handover: how to continue

1. **Toolchain.** Forge CLI 16 needs **Node ≥ 22.23.4**; this machine has 22.17. Upgrade Node, then run `npm i -g @forge/cli@latest`.
2. **Log in.** Run `forge login` with an API token from https://id.atlassian.com/manage-profile/security/api-tokens.
3. **Register.** Run `forge register`. It replaces the placeholder `app.id` in `manifest.yml`.
4. **Build and deploy:**
   ```bash
   npm install && npm run ui:install && npm run build
   npm test && npm run smoke
   forge deploy -e development
   forge install -e development --site <site>.atlassian.net --product jira
   forge install -e development --site <site>.atlassian.net --product confluence
   ```
   Teamwork Graph scopes need an **org admin** to approve the install.
5. **Live test checklist** (also the demo flow; see `docs/DEMO_SCRIPT.md`):
   - [ ] Global page → Diagnostics: all green, or understood.
   - [ ] Sample Data → seed into a company-managed project and a space.
   - [ ] ECO panel → Run analysis. Check the docs/tickets found. CQL indexing lag can take a minute after seeding; re-run if needed.
   - [ ] Add the validator to the workflow's *Done* transition (new workflow editor). The transition must be **blocked**.
   - [ ] Create approvals → sub-tasks appear (or linked tasks if there is no sub-task type).
   - [ ] Post SOP redlines → footer comment on SOP-ASM-014.
   - [ ] Complete the approvals → the transition **passes**.
   - [ ] Publish audit report → Confluence page, with a remote link on the ECO.
   - [ ] Add the label `rippleguard` to a new ECO → autopilot comment appears (check `forge logs`).
   - [ ] Rovo chat: "@RippleGuard what breaks if we replace BC-X200?"
   - [ ] Rovo Studio agent → Tools → Connected apps → RippleGuard → call `check-change-impact`.
   - [ ] What-If Simulator → Convert to ECO.
6. **Debugging:** run `forge logs -e development --since 15m`. Every service logs structured JSON (`{"at":"analysis.done",...}`).
7. **Local UI development:** run `cd static/ui && npm run dev` (panel) or `npm run dev:page` (global page). This uses mock data.

## Open risks: verify on a live site
- [ ] **TWG curated field names** (`jiraWorkItem`, `confluencePageLinkedConfluencePages`, `atlassianUserAssignedJiraWorkItems`). Check that they return data (Diagnostics + `forge logs`). Adjust the queries in `src/services/teamworkGraph.js` with TWG Labs (https://teamwork-graph.atlassian.com/query-builder).
- [ ] **Validator args:** whether `args.user.accountId` is present (only used for the ledger actor).
- [ ] **Rovo/MCP context:** where the invoking user's account id lives, and `asUser` behaviour for external MCP clients.
- [ ] **Bulk `permissions/check` for another user as the app.** The per-issue fallback exists; confirm which one works.
- [ ] **Timing:** `panel.runAnalysis` (21 s budget), `page.seedSample` and `page.resetSample` against the 25 s limit. If seeding is slow, move it to the queue consumer.
- [ ] **Dashboard scale:** `page.getDashboard` loads up to 500 analyses. Paginate if this becomes slow.
- [ ] **Forge LLM:** usage is billed to the developer, and `claude-haiku-5-5` availability needs confirming. The narrative falls back to a template automatically.
- [ ] **Agent assignment:** check whether a Forge `rovo:agent` gets the Jira "Work item" surface toggle.

## Ideas backlog (ranked)
1. **Marketplace submission**, for the bonus prize.
2. **Confluence BOM-table parsing** into a reverse where-used index stored in Forge SQL. This gives multi-level BOM ripple.
3. **CCB meeting packet:** an agenda of pending ECOs with recommended decisions, as a Rovo action plus a Confluence page.
4. **Jira Assets** for live inventory quantities used in disposition.
5. **`graph:connector`** to publish part and ECO objects into Teamwork Graph.
6. **Weekly "changes affecting your area" digest** via a scheduled trigger.
