<div align="center">

<img src="docs/assets/hero.svg" alt="RippleGuard: see the ripple before it hits the line" width="100%"/>

<h3>The zero-egress Engineering Change Order impact radar for hardware teams on Jira &amp; Confluence</h3>

<p>
  <img alt="Atlassian Forge" src="https://img.shields.io/badge/Atlassian-Forge-0C66E4?style=for-the-badge&logo=atlassian&logoColor=white"/>
  <img alt="Runs on Atlassian" src="https://img.shields.io/badge/Runs%20on-Atlassian-22A06B?style=for-the-badge"/>
  <img alt="Rovo Agent" src="https://img.shields.io/badge/Rovo-Agent%20%2B%20Skill-8270DB?style=for-the-badge"/>
  <img alt="MCP" src="https://img.shields.io/badge/MCP-rovo%3Amcp-6E5DC6?style=for-the-badge"/>
  <img alt="Teamwork Graph" src="https://img.shields.io/badge/Teamwork-Graph-E2B203?style=for-the-badge"/>
</p>
<p>
  <img alt="Tests" src="https://img.shields.io/badge/tests-121%20passing-22A06B?style=flat-square"/>
  <img alt="Node" src="https://img.shields.io/badge/node-22%2B-339933?style=flat-square&logo=node.js&logoColor=white"/>
  <img alt="React" src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black"/>
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"/>
  <img alt="Codegeist 2026" src="https://img.shields.io/badge/Codegeist-2026-FF5630?style=flat-square"/>
</p>

<b><a href="#-the-problem">Problem</a> · <a href="#-what-rippleguard-does">Features</a> · <a href="#-see-it">Screens</a> · <a href="#-live-status">Live status</a> · <a href="#-architecture">Architecture</a> · <a href="#-quick-start">Quick start</a> · <a href="#-try-it-in-60-seconds">Try it</a> · <a href="#-rovo-agent--mcp">Rovo &amp; MCP</a></b>

<br/><br/>

<img src="docs/assets/tour.gif" alt="RippleGuard product tour" width="92%"/>

</div>

---

## 🌊 The problem

> *"Replace battery connector BC-X200 with BC-Y350."* One line in a ticket. It touches two assembly SOPs, an end-of-line test, a BOM, a 5,000-piece purchase order, a second ECO that is already changing the same part, and four departments that must sign off. **Miss one and the line builds the wrong battery pack.**

- In one published case study, engineering change orders consumed **one third to one half of engineering capacity** (Loch &amp; Terwiesch, 1999).
- ECOs cost a median **10% of total new-product-development spend** (APQC, 325 companies).
- A change caught late costs **5–10× more** than one caught in design.
- In regulated industries an uncontrolled change is an enforcement problem. **Design controls were the most-cited quality-system violation in 2024 FDA medical-device warning letters**. Since **Feb 2, 2026**, FDA's QMSR has aligned with ISO 13485, which requires every change to be reviewed, verified and approved *before* implementation.

**Who has this problem?** Thousands of small and mid-size hardware teams: EV and e-mobility, medtech, robotics, contract manufacturers. They already run BOMs and SOPs in **Confluence** and ECOs in **Jira**, without a PLM system. In that setup nothing links the change to the documents, orders and approvals it affects. RippleGuard is for this stage, before a PLM; it does not replace one.

| Existing option | Why it falls short |
|---|---|
| PLM connectors (Windchill, Aras, Arena) | Sync fields, and need a separate PLM system to sync with |
| QMS SaaS (Ketryx, etc.) | External SaaS, sales-led, built around risk registers rather than *change impact* |
| Traceability apps (R4J, Xray) | No parts, BOMs, effectivity, disposition or supplier awareness |
| JSM change management | ITIL change for IT, with no form/fit/function, where-used or disposition |

## 🛡️ What RippleGuard does

RippleGuard turns every proposed part change into an **explainable impact radar** inside Jira. It finds every affected SOP, BOM and supplier order, routes the change to the right approvers, **blocks release until the evidence exists**, and writes the audit pack. All of it **runs on Atlassian**, and no data ever leaves your site.

<table>
<tr>
<td width="50%" valign="top">

### 🎯 Blast Radius Radar
An interactive force-directed graph centred on the ECO:
- 🔴 **red** = affected SOPs, work instructions, BOMs and specs
- 🟡 **yellow** = open supplier POs and JSM requests
- 🔵 **blue** = required approvers
- 🟣 **purple** = *conflicting ECOs on the same part*

Click any node to open the Confluence page or Jira issue.

</td>
<td width="50%" valign="top">

<img src="docs/assets/radar-live.gif" alt="Live blast radius radar" width="100%"/>

</td>
</tr>
</table>

| | Feature | What makes it real, not a demo |
|---|---|---|
| 🧪 | **What-If Simulator** | Sandbox a change *before* writing an ECO. Returns a risk score (0–100), an estimated delay in days with the critical path, Class I/II and the departments involved. Nothing is created and nobody is notified. One click converts it into an official ECO. |
| 📐 | **Change classification** | Real configuration-management semantics: **form / fit / function**, interchangeability, Class I/II, and requalification triggers (**FAI** per AS9102, **PPAP** per IATF 16949, design validation for ISO 13485/QMSR). |
| 📊 | **Explainable risk** | No black box. Every point is a named factor with its reason: *"Not interchangeable +10"*, *"1 open supplier order (5,000 units) +7"*, *"Conflicting ECO +15"*. The weights are rules of thumb, not calibrated on field data. |
| 👥 | **Approver routing** | Picks Quality, Procurement, Safety, Manufacturing, Regulatory and Document Control from the actual impact. Approvers come from your configuration, SOP owners and ticket assignees, balanced by **open workload from Teamwork Graph**. Admins can make departments mandatory per change type, and re-running an analysis never drops a requirement within a revision. |
| ⛔ | **Hard production gate** | A Jira **workflow validator** refuses *Ready for Production* or *Done* while any RippleGuard approval is open, and names the people it is waiting on. |
| ✍️ | **Auto-redline SOPs** | Posts a draft redline on each affected Confluence SOP, showing the exact paragraph or table row with the old part number ~~struck in red~~ and the new one in green. Ratings and dimensions are listed for a manual check; revision history is left alone. Idempotent per page version. |
| 📦 | **Disposition &amp; effectivity** | Advice per stock location (stores, WIP, finished goods, supplier, field): use-as-is, use-up, rework, scrap or return-to-vendor, plus field-retrofit warnings for safety-critical changes. |
| 🧩 | **Where-used tracing** | Follows the changed part up through sub-assemblies, from BOM tables on Confluence pages and an imported CSV. The check for an assembly warns when it contains a held component. |
| 🔗 | **Conflicting-change detection** | Flags any other open ECO touching the same part number. This is the costliest miss in real change boards. |
| 🧾 | **Audit-ready compliance report** | One click publishes a Confluence page with the clause matrix (ISO 9001, ISO 13485, FDA QMSR, AS9100, IATF 16949), approvals and sign-offs, and blast radius. |
| 🔐 | **Tamper-evident ledger** | Every ECO event is **SHA-256 hash-chained** in Forge storage. Change one past event and verification shows *TAMPER DETECTED at #n*. |
| 🤖 | **@RippleGuard Rovo agent** | Chat with it, or add the `rippleguard` label to hand it the ticket: it analyses the ECO, creates approval sub-tasks, posts redlines and comments a summary. |
| 🔌 | **MCP server** | `check-change-impact`, `list-active-eco-holds`, `get-eco-gate-status` and `simulate-part-change` are exposed through `rovo:mcp`. An ERP, purchasing bot or Rovo Studio agent can ask *"is BC-X200 on hold?"* before it buys obsolete parts. |
| 🚀 | **1-click sample data** | Seeds a realistic EV-scooter battery-pack scenario (4 SOPs/specs plus a BOM, supplier PO, conflicting ECO and main ECO) into *your* project and space. One-click reset. |

## 👀 See it

<table>
<tr>
<td width="50%"><img src="docs/assets/screens/page-simulator.png" alt="What-If simulator"/><p align="center"><b>What-If Simulator:</b> risk, delay, class and departments before an ECO exists</p></td>
<td width="50%"><img src="docs/assets/screens/page-portfolio.png" alt="Change portfolio"/><p align="center"><b>Portfolio:</b> every ECO in flight, its gate, and the parts on hold</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/panel-risk.png" alt="Explainable risk"/><p align="center"><b>Explainable risk:</b> every point has a reason; Class I/II, FAI and PPAP</p></td>
<td><img src="docs/assets/screens/panel-approvals.png" alt="Approvals and gate"/><p align="center"><b>Approvals &amp; gate:</b> who must sign, and exactly why release is blocked</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/panel-disposition.png" alt="Disposition"/><p align="center"><b>Disposition &amp; effectivity</b> per stock location</p></td>
<td><img src="docs/assets/screens/panel-compliance.png" alt="Compliance and ledger"/><p align="center"><b>Compliance matrix</b> and a hash-chained, verifiable ledger</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/page-sample.png" alt="Sample data"/><p align="center"><b>Onboarding:</b> 1-click sample scenario and live diagnostics</p></td>
<td><img src="docs/assets/screens/panel-radar-dark.png" alt="Dark mode"/><p align="center"><b>Dark mode</b> through Atlassian design tokens</p></td>
</tr>
</table>

<sub>The screenshots come from the UI's built-in preview mode, which uses its own mock data, so part ratings and scores differ from the 1-click sample scenario. Live screenshots are under [Live status](#-live-status).</sub>

## ✅ Live status

RippleGuard **v2.3.0 is deployed to Forge production** and installed on a live Jira + Confluence Cloud site (9 December 2026), using the sample EV battery-pack scenario.

| Step | Seen on the live site |
|---|---|
| Impact analysis | Risk 100, Class I, 4 affected documents, 1 supplier ticket, 1 conflicting ECO, AI summary |
| Approvals | One sub-task per department; sign-offs by a second, designated approver |
| Production gate | Move to *Done* blocked while approvals were open, then allowed once all were signed |
| SOP redlines | 3 redlines posted to Confluence |
| Audit report | Published to Confluence, all four clause rows **MET** (since then, document control (7.5.3) stays *pending* until the revised documents are released, not just redlined) |
| Ledger | 16 hash-chained events, chain verified, including the ECO release |

On 20 December 2026 the MCP server was also checked live from Claude Code: `check-change-impact` and `get-eco-gate-status` returned the right answers.

Not yet verified live: the Rovo chat agent, the other two MCP tools, attachment search and the `rippleguard` label autopilot (see [Known limitations](#-known-limitations)).

<table>
<tr>
<td width="50%"><img src="docs/assets/screens/live/panel-summary.png" alt="Impact analysis on a live ECO"/><p align="center"><b>Live analysis</b> with AI summary</p></td>
<td width="50%"><img src="docs/assets/screens/live/gate-blocked.png" alt="Production gate blocking a transition"/><p align="center"><b>Production gate</b> refusing release</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/live/approvals-signed.png" alt="Signed approvals"/><p align="center"><b>Signed approvals</b></p></td>
<td><img src="docs/assets/screens/live/sop-redline.png" alt="SOP redline in Confluence"/><p align="center"><b>SOP redline</b> in Confluence</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/live/audit-report.png" alt="Audit report in Confluence"/><p align="center"><b>Audit report</b></p></td>
<td><img src="docs/assets/screens/live/ledger.png" alt="Verified ledger"/><p align="center"><b>Verified ledger</b></p></td>
</tr>
</table>

## 🔄 How an ECO flows

```mermaid
sequenceDiagram
    autonumber
    actor Eng as Engineer
    participant Sim as What-If Simulator
    participant ECO as Jira ECO
    participant RG as RippleGuard engine
    participant G as Teamwork Graph · Confluence · Jira · JSM
    participant Gate as Workflow validator
    Eng->>Sim: BC-X200 → BC-Y350 (fit + function)
    Sim->>RG: simulate (read-only)
    RG->>G: where-used (CQL / JQL / graph), as the user
    RG-->>Eng: Risk 84 · 20 days · Class I · 5 departments
    Eng->>ECO: Convert to official ECO
    Eng->>ECO: add label "rippleguard" (assign to @RippleGuard)
    ECO->>RG: trigger → queue → pipeline
    RG->>G: approval sub-tasks · SOP redlines · summary comment
    Eng->>Gate: transition to "Ready for Production"
    Gate-->>Eng: ⛔ Blocked: Quality (Priya), Safety (Dana) pending
    Note over ECO,Gate: approvers complete their sub-tasks
    Eng->>Gate: transition again
    Gate-->>Eng: ✅ Released, logged to the hash-chained ledger
    Eng->>RG: Publish audit report → Confluence
```

## 🏗️ Architecture

<img src="docs/assets/architecture.svg" alt="RippleGuard architecture" width="100%"/>

| Forge module | Key | Purpose |
|---|---|---|
| `jira:issuePanel` (Custom UI) | `rippleguard-issue-panel` | Impact Radar, risk, approvals and gate, disposition, compliance and audit, ECO profile |
| `jira:globalPage` (Custom UI) | `rippleguard-global-page` | Portfolio, What-If simulator, part-hold lookup, ledger, settings, sample data and diagnostics |
| `jira:workflowValidator` | `rippleguard-production-gate` | Hard production gate (company- and team-managed projects) |
| `rovo:agent` | `rippleguard-agent` | @RippleGuard, the ECO impact analyst with 8 actions |
| `rovo:skill` | `eco-impact-triage` | Reusable triage playbook that other agents can adopt |
| `rovo:mcp` | `rippleguard-mcp` | 4 read-only tools for ERP, Rovo Studio and MCP clients |
| `action` ×8 | `check-change-impact`, … | Shared by the agent, the skill and MCP |
| `trigger` + `consumer` | `rippleguard-issue-trigger` | Autopilot when the `rippleguard` label is added (900 s async pipeline) |
| `llm` | `rippleguard-llm` | Forge LLM (Claude Haiku 4.5 by default) narrative summaries, with a deterministic fallback |

### Design principles
- **Zero egress.** There are no `permissions.external`, no remotes and no third-party APIs. AI runs on **Forge LLM** only, and every AI step has a deterministic fallback.
- **Permission-aware.**
  - The UI, agent and MCP call products with `api.asUser()`, so users only see what they can already open.
  - Background paths can't impersonate the user (the autopilot consumer, and the validator, which only reads sub-task status). They run as the app and **filter every result through Jira `permissions/check` and Confluence `permission/check`** for the initiating user.
- **Deterministic core, explainable AI.** Classification, risk, routing, delay, disposition and clause mapping are pure, unit-tested functions in [`src/domain`](src/domain). The LLM only writes prose.
- **Works on any site.** ECOs are detected by label, issue type or summary prefix. Part numbers use a configurable regex with a live tester. Issue types, sub-task types, spaces and service desks are discovered at runtime.
- **Degrades instead of failing.** If Confluence isn't installed, Teamwork Graph returns nothing, or the LLM is off, the result is a warning, never a broken screen.

## 🚀 Quick start

**Prerequisites:**
- Node.js **22.23+**
- [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) (`npm i -g @forge/cli`)
- An Atlassian Cloud site with Jira and Confluence. JSM is optional.

```bash
git clone https://github.com/ash41106/RippleGuard.git && cd RippleGuard
npm install
npm run ui:install && npm run build          # builds both Custom UI bundles

forge login
forge register                               # writes your app id into manifest.yml
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
forge install -e development --site <your-site>.atlassian.net --product confluence

# production
forge deploy -e production
forge install -e production --site <your-site>.atlassian.net --product jira
```

> Teamwork Graph scopes need an **org admin** to approve the install. Forge LLM usage is billed to the app developer; you can switch AI narratives off in **Settings**.

**Add the production gate:**
1. In Jira, go to **Project settings → Workflows → (new editor)**.
2. Select the *Ready for Production* or *Done* transition.
3. Add a rule: **Validate details → RippleGuard production gate**.

## 🧭 Try it in 60 seconds
1. Open **Apps → RippleGuard → Sample Data**. Choose a Jira project and a Confluence space (and a JSM desk, optionally), then click **Load sample data**.
2. Open the created ECO (*"Replace battery connector BC-X200 with BC-Y350 on ES-300 pack"*). In the **RippleGuard Impact Radar** panel, click **Run impact analysis**.
3. Try to move the ECO to *Done*. **The gate blocks it** and lists the pending approvers. (The gate only applies to workflows where a Jira admin attached the *RippleGuard production gate* validator, see Quick start.)
4. Click **Create approvals**, then **Post SOP redlines**. Open *SOP-ASM-014* in Confluence to see the redline.
5. Ask Rovo: *"@RippleGuard what breaks if we replace BC-X200?"*
6. Complete the approval sub-tasks. **Sign-off is revision-bound and separation-of-duties is on by default**: the ECO reporter cannot sign, only the task's assignee (or a configured department approver) can, app accounts cannot, and without configured approvers one person cannot sign several departments. A solo evaluator should either configure approvers per department in **Settings → Approvals** or relax `approvalPolicy` (`independentApprover`, `assigneeMustSign`) there; invite a second user to approve for the full experience. The gate now passes. Click **Publish audit report** and check that the ledger shows **Chain intact ✓**.
7. Open **What-If Simulator** and try your own change.

## 🤖 Rovo agent & MCP

**In Rovo chat:**
- *"Analyze the blast radius of this ECO"*
- *"Is ENG-42 ready for production?"*
- *"Create the required approvals"*

**Autopilot:** add the label `rippleguard` to an ECO. RippleGuard then analyses it, creates approvals, redlines the SOPs and comments a summary. Admins can also turn on the agent's *Work item* surface where Rovo supports it.

**MCP tools.** Enable them under Admin → Apps → Connected apps → RippleGuard → Tools, then connect at `https://mcp.atlassian.com/forge/<app-id>`.

| Tool | Input | Returns |
|---|---|---|
| `check-change-impact` | `partNumber` | `onHold`, controlling ECOs, risk, replacement part, recommendation |
| `list-active-eco-holds` | `limit?` | every part on an active ECO hold |
| `get-eco-gate-status` | `issueKey` | `ready` / `blocked`, pending approvals, reasons |
| `simulate-part-change` | `currentPart`, `proposedPart?`, `description?` | risk, delay, class, impacted SOPs, tickets, departments |

## 🧪 Quality

```bash
npm test          # 121 tests: domain engine + integration tests on an in-memory Jira/Confluence/KVS (node:test)
npm run test:hard # scored stress test: odd ECO texts, 300 pages, outages, gate bypass attempts (simulated site)
npm run smoke     # end-to-end smoke of every service against a mocked Forge runtime
npm run build     # both Custom UI bundles
```

The manifest is validated with Atlassian's own `@forge/manifest` validator. Every scope has been checked against the Forge scope registry.

## ⚠️ Known limitations
- **Rovo chat is not verified live.** The agent and skill are declared in the manifest and pass `forge lint`, but Rovo chat was not available on the test site. Two of the four MCP tools were checked live.
- **Autopilot is not verified live.** Jira issue events did not appear to reach the production install. Release and reopen are therefore also recorded when the issue panel is opened, and part-hold lookups reconcile on read; the label autopilot depends on the event trigger.
- **Part-number extraction is heuristic.** It understands formats like `BC-X200`, `1N4148`, `74HC595`, `123-456-789`, and plain numbers after "P/N", "part number", "replaced by" or "supersedes". Dates, package names (TO-220, SOT-23) and reference designators (R12, C14) are deliberately ignored; material grades and bare numbers with no context are not parsed. Part numbers with spaces (`SPA 1500`, `0 986 494 123`) are read when the text names both the old and the new one; otherwise enter them in the profile. `test/hard` holds 68 ECO texts and 67 are read as expected, but the parser was tuned on them: before tuning, 15 of 20 texts it had not seen were read correctly. Always review the extracted parts in the **Profile** tab; edits are saved and bind the approvals to that revision.
- **Where-used depends on how BOMs are written.** Confluence pages classed as BOMs need a table with a part-number column; the assembly comes from a parent or level column, an "Assembly:" line or the page title. The live search follows a few levels; import a CSV for deep structures.
- **Document search sees what the person running the analysis sees.** Use "Always-required approvals" in Settings for departments that must never be left out.
- **A deleted ECO may keep its hold** if Jira's delete event does not arrive; an administrator can lift it in Part Hold Lookup.
- **Only tracked ECOs are gated.** An issue becomes an ECO by label, issue type or summary prefix; until RippleGuard has analysed it or created approvals, a transition on an issue that no longer matches those rules is not gated (failing open avoids freezing unrelated workflows). Attach the validator only to your ECO issue type's workflow.
- **Sign-offs bind to the structured change** (parts, form/fit/function, safety, regulatory, effectivity, change type, and the ratings, dimensions and materials named in the text), not to every word. Editing prose without changing those facts does not reset approvals; re-run the analysis and review the Profile tab after any substantive rewrite.
- **Independence covers the reporter, the creator and anyone who edited what the ECO changes.** Running the analysis or fixing a typo doesn't disqualify an approver.
- **New orders, service requests, ECOs and document changes after the analysis block release until it is re-run.** Existing sign-offs stay valid after that re-run unless it adds a department. The same applies when a controlled document (SOP, work instruction, BOM, test procedure, spec, drawing) is changed or added. A page the app itself can't read is reported as not re-checked, and a new document can take a few minutes to appear in Confluence search.
- **If app storage is down**, only the default gated statuses are enforced, because custom ones are stored there.
- **A sign-off is a Jira status change**, not an electronic signature under FDA 21 CFR Part 11.
- **The gate applies only to workflows where a Jira admin attached the RippleGuard validator.**
- **The ledger is tamper-evident, not tamper-proof.** The hash chain and a KVS anchor detect edits and truncation by anyone but the app itself; the Jira anchor property is only a mirror.
- **Separation of duties is on by default** (see Try it in 60 seconds); an admin can relax it in Settings.

## 📁 Project structure

```
manifest.yml                 Forge modules, scopes, resources
src/domain/                  pure engine: extraction, classification, risk, routing, delay,
                             disposition, compliance, redlines, ledger, graph, report
src/services/                Jira · Confluence · JSM · Teamwork Graph · KVS · Forge LLM, orchestrator
src/handlers/                Custom UI resolvers · Rovo actions/MCP · validator · autopilot
static/ui/                   React 18 + Vite: issue panel and global page
skills/eco-impact-triage/    Rovo skill (SKILL.md)
resources/agent/prompt.md    Rovo agent system prompt
test/                        unit + end-to-end domain tests
docs/                        architecture contract, research, demo script, assets
PROGRESS.md                  progress log and handover notes
```

## 🏆 Codegeist 2026

| | |
|---|---|
| **Category** | Apps for Specialized Industries: Manufacturing &amp; Hardware Engineering |
| **Bonus: Rovo agents** | `rovo:agent` + reusable `rovo:skill` + 8 `action`s that other agents can invoke |
| **Bonus: Atlassian MCP** | `rovo:mcp` server with 4 tools |
| **Bonus: Teamwork Graph** | `requestTeamworkGraph`: linked-page ripples (depth-2 impact) and approver workload |
| **Runs on Atlassian** | Zero egress: Forge functions, KVS and Forge LLM only |

## 🗺️ Roadmap
- Confluence BOM-table parsing into a reverse where-used index stored in Forge SQL
- Jira Assets integration for live inventory quantities
- CCB meeting packet generation (agenda of pending ECOs with recommended decisions)
- `graph:connector` to publish part and ECO relationships into Teamwork Graph
- Marketplace listing

## 📄 License

[MIT](LICENSE) © 2026 Ashpreet Singh Saini

<div align="center"><sub>Built on Atlassian Forge. <b>See the ripple before it hits the line.</b></sub></div>
