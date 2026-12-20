<div align="center">

<img src="docs/assets/hero.svg" alt="RippleGuard: see the ripple before it hits the line" width="100%"/>

<h3>Change one part, and RippleGuard shows everything it touches.<br/>Then it blocks the release until the right people have signed.</h3>

<p>An engineering change order (ECO) impact radar and release gate for hardware teams on Jira &amp; Confluence.</p>

<p>
  <a href="https://github.com/ash41106/RippleGuard/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ash41106/RippleGuard/actions/workflows/ci.yml/badge.svg"/></a>
  <img alt="Atlassian Forge" src="https://img.shields.io/badge/Atlassian-Forge-0C66E4?logo=atlassian&logoColor=white"/>
  <img alt="Eligible for Runs on Atlassian" src="https://img.shields.io/badge/Runs%20on%20Atlassian-eligible-22A06B"/>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"/></a>
  <img alt="Codegeist 2026" src="https://img.shields.io/badge/Codegeist-2026-FF5630"/>
</p>

<b><a href="#the-problem">Problem</a> · <a href="#see-it-work">See it work</a> · <a href="#try-it">Try it</a> · <a href="#what-it-does">Features</a> · <a href="#what-has-been-proven">Proof</a> · <a href="#how-it-is-built">Architecture</a> · <a href="JUDGES.md">Guide for judges</a></b>

<br/><br/>

<!-- VIDEO: when the YouTube link exists, replace VIDEO_URL and remove these two comment lines.
<a href="VIDEO_URL"><img src="docs/assets/video-poster.jpg" alt="Watch the RippleGuard demo, 2 minutes 57 seconds" width="92%"/></a>
-->

</div>

## The problem

> *"Replace battery connector BC-X200 with BC-Y350."* One line in a ticket.

<img src="docs/assets/clips/1-ripple.webp" alt="One part change spreads to an assembly procedure, an end-of-line test, a 5,000-piece order, a conflicting change and six departments. Miss one and the wrong battery pack is built." width="100%"/>

That line touches an assembly procedure, an end-of-line test, a connector spec, a bill of materials, a 5,000-piece purchase order, a second change to the same part, and six departments that must sign off. **Miss one and the line builds the wrong battery pack.**

- In one published case study, engineering changes used **one third to one half of engineering capacity** (Loch &amp; Terwiesch, 1999).
- **Design controls were the most-cited quality-system violation** in 2024 FDA medical-device warning letters.

**Who it is for:** small and mid-size hardware teams (EV, medtech, robotics, contract manufacturing) that keep SOPs and BOMs in **Confluence** and changes in **Jira**, with no PLM system. Nothing connects the two. RippleGuard does, and it does not replace a PLM.

## See it work

These clips are from the real app on a live Jira and Confluence site, with sample data and added captions.

<table>
<tr>
<td width="50%" valign="top"><img src="docs/assets/clips/2-impact.webp" alt="Impact radar marking four documents, an open order for 5,000 parts and a conflicting change" width="100%"/><br/><b>1. See the impact.</b> One click finds the affected documents, open orders, conflicting changes and parent assemblies.</td>
<td width="50%" valign="top"><img src="docs/assets/clips/3-blocked.webp" alt="Moving the change to Done fails and Jira lists six departments that have not approved" width="100%"/><br/><b>2. Release is refused.</b> Moving the issue to <i>Done</i> fails, and Jira names every approval still missing.</td>
</tr>
<tr>
<td valign="top"><img src="docs/assets/clips/4-released.webp" alt="A second change with all six approvals signed and its gate open" width="100%"/><br/><b>3. Signed means released.</b> This change has all six sign-offs, so its gate is open.</td>
<td valign="top"><img src="docs/assets/clips/5-redline.webp" alt="A Confluence redline with the old part number struck out in red and the new one in green" width="100%"/><br/><b>4. SOPs get redlined.</b> A draft edit appears on the Confluence page: old part in red, new part in green.</td>
</tr>
<tr>
<td valign="top"><img src="docs/assets/clips/6-ledger.webp" alt="Hash-chained ledger marked intact, followed by the audit report in Confluence" width="100%"/><br/><b>5. The audit trail writes itself.</b> Each event is hash-chained, and one click publishes the report.</td>
<td valign="top"><img src="docs/assets/clips/7-mcp.webp" alt="An AI assistant asks through MCP whether a part can be used and is told the change is blocked" width="100%"/><br/><b>6. Ask from outside Jira.</b> An AI assistant checks a part or a change through Atlassian MCP.</td>
</tr>
</table>

## Try it

| You have | Do this | You get |
|---|---|---|
| **2 minutes** | `npm run demo`, then open http://localhost:4173 | The app's real interface in your browser with made-up data. No Atlassian account needed. |
| **10 minutes** | Install the app, then **Apps → RippleGuard → Sample Data → Load sample data** | The full battery-connector scenario in your own Jira and Confluence |
| **An afternoon** | [Deploy it yourself](#deploy-it-yourself) | Your own copy of the app |

```bash
git clone https://github.com/ash41106/RippleGuard.git && cd RippleGuard
npm install
npm run demo
```

[JUDGES.md](JUDGES.md) is a click-by-click tour, including how to test approvals when you are on your own.

## What it does

**In short:** it finds what a change affects, scores the risk with reasons, works out who must approve, blocks release in Jira until they have, drafts the SOP edits and keeps the audit record.

<details>
<summary><b>All features in detail</b></summary>
<br/>

| | Feature | How it works |
|---|---|---|
| 🧪 | **What-If Simulator** | Sandbox a change *before* writing an ECO. Returns a risk score (0–100), an estimated delay in days with the critical path, Class I/II and the departments involved. Nothing is created and nobody is notified. One click converts it into an official ECO. |
| 📐 | **Change classification** | Real configuration-management semantics: **form / fit / function**, interchangeability, Class I/II, and requalification triggers (**FAI** per AS9102, **PPAP** per IATF 16949, design validation for ISO 13485/QMSR). |
| 📊 | **Explainable risk** | No black box. Every point is a named factor with its reason: *"Not interchangeable +10"*, *"1 open supplier order (5,000 units) +7"*, *"Conflicting ECO +15"*. The weights are rules of thumb, not calibrated on field data. |
| 👥 | **Approver routing** | Picks Quality, Procurement, Safety, Manufacturing, Regulatory and Document Control from the actual impact. Approvers come from your configuration, SOP owners and ticket assignees, balanced by **open workload from Teamwork Graph**. Admins can make departments mandatory per change type, and re-running an analysis never drops a requirement within a revision. |
| ⛔ | **Release gate** | A Jira **workflow validator** refuses *Ready for Production* or *Done* while any RippleGuard approval is open, and names the people it is waiting on. |
| ✍️ | **Auto-redline SOPs** | Posts a draft redline on each affected Confluence SOP, showing the exact paragraph or table row with the old part number ~~struck in red~~ and the new one in green. Ratings and dimensions are listed for a manual check; revision history is left alone. Idempotent per page version. |
| 📦 | **Disposition &amp; effectivity** | Advice per stock location (stores, WIP, finished goods, supplier, field): use-as-is, use-up, rework, scrap or return-to-vendor, plus field-retrofit warnings for safety-critical changes. |
| 🧩 | **Where-used tracing** | Follows the changed part up through sub-assemblies, from BOM tables on Confluence pages and an imported CSV. The check for an assembly warns when it contains a held component. |
| 🔗 | **Conflicting-change detection** | Flags any other open ECO touching the same part number. |
| 🧾 | **Audit-ready compliance report** | One click publishes a Confluence page with the clause matrix (ISO 9001, ISO 13485, FDA QMSR, AS9100, IATF 16949), approvals and sign-offs, and blast radius. |
| 🔐 | **Tamper-evident ledger** | Every ECO event is **SHA-256 hash-chained** in Forge storage. Change one past event and verification shows *TAMPER DETECTED at #n*. |
| 🤖 | **@RippleGuard Rovo agent** | Chat with it, or add the `rippleguard` label to hand it the ticket: it analyses the ECO, creates approval sub-tasks, posts redlines and comments a summary. |
| 🔌 | **MCP server** | `check-change-impact`, `list-active-eco-holds`, `get-eco-gate-status` and `simulate-part-change` are exposed through `rovo:mcp`. An ERP, purchasing bot or Rovo Studio agent can ask *"is BC-X200 on hold?"* before it buys obsolete parts. |
| 🚀 | **1-click sample data** | Seeds a realistic EV-scooter battery-pack scenario (4 SOPs/specs plus a BOM, supplier PO, conflicting ECO and main ECO) into *your* project and space. One-click reset. |

</details>

### Why the gate can be trusted

A gate is only useful if nobody can quietly walk around it.

| Someone tries to… | What happens |
|---|---|
| Release with an approval open | Jira refuses the transition and names what is missing |
| Approve their own change, or one they edited | The sign-off does not count |
| Change the part or rating after sign-off | Earlier sign-offs go stale |
| Fake an approval with a label or a copied task | It is ignored; only tasks RippleGuard recorded count |
| Delete a rejected approval | The change stays blocked |
| Edit an SOP or open a new order after the analysis | Release is held until the analysis is re-run |
| Edit a past ledger event | Verification shows where the chain breaks |

The gate applies to workflows where a Jira admin has added the RippleGuard validator.

### How it compares

| Existing option | Where it falls short for these teams |
|---|---|
| PLM connectors (Windchill, Aras, Arena) | Sync fields, and need a separate PLM system |
| External quality-management software | Built around risk registers rather than part-change impact |
| Traceability apps (R4J, Xray) | Cover requirements and tests, not parts, BOMs, stock or suppliers |
| JSM change management | IT change, with no form/fit/function, where-used or stock disposition |

## What has been proven

RippleGuard **2.8.0 runs in Forge production** on a live Jira and Confluence Cloud site.

| Check | Result | Where |
|---|---|---|
| Impact analysis | Risk 100, Class I, 4 documents, 1 supplier order, 1 conflicting ECO | ✅ Live |
| Release gate | Refused with approvals open, allowed after 6 of 6 | ✅ Live |
| SOP edited after the analysis | Release held, then cleared after a re-run | ✅ Live |
| Redlines and audit report | 3 redlines and the report published to Confluence | ✅ Live |
| Ledger | 16 events, chain verified | ✅ Live |
| MCP: `check-change-impact`, `get-eco-gate-status` | Right answers from an external AI client | ✅ Live |
| Automated tests | 126 pass, including integration tests on a simulated Jira and Confluence | ✅ CI |
| Rovo chat, the other two MCP tools, label autopilot, attachment search | Built, but **not yet confirmed on a live site** | ⚠️ |

<details>
<summary><b>Live screenshots</b></summary>
<br/>
<table>
<tr>
<td width="50%"><img src="docs/assets/screens/live/panel-summary.png" alt="Impact analysis on a live ECO"/><p align="center">Impact analysis with AI summary</p></td>
<td width="50%"><img src="docs/assets/screens/live/gate-blocked.png" alt="Jira refusing the transition"/><p align="center">Jira refusing the release</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/live/approvals-signed.png" alt="Signed approvals"/><p align="center">All approvals signed</p></td>
<td><img src="docs/assets/screens/live/sop-redline.png" alt="SOP redline in Confluence"/><p align="center">SOP redline in Confluence</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/live/audit-report.png" alt="Audit report in Confluence"/><p align="center">Audit report. Since this was taken, clause 7.5.3 stays <i>pending</i> until the revised documents are released.</p></td>
<td><img src="docs/assets/screens/live/ledger.png" alt="Verified ledger"/><p align="center">Verified ledger</p></td>
</tr>
</table>
</details>

<details>
<summary><b>More of the interface (preview data)</b></summary>
<br/>
<table>
<tr>
<td width="50%"><img src="docs/assets/screens/page-simulator.png" alt="What-If Simulator"/><p align="center">What-If Simulator</p></td>
<td width="50%"><img src="docs/assets/screens/page-portfolio.png" alt="Change portfolio"/><p align="center">Portfolio and parts on hold</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/panel-risk.png" alt="Risk breakdown"/><p align="center">Risk, point by point</p></td>
<td><img src="docs/assets/screens/panel-disposition.png" alt="Disposition"/><p align="center">What to do with existing stock</p></td>
</tr>
<tr>
<td><img src="docs/assets/screens/panel-compliance.png" alt="Compliance matrix"/><p align="center">Compliance matrix</p></td>
<td><img src="docs/assets/screens/panel-radar-dark.png" alt="Dark mode"/><p align="center">Dark mode</p></td>
</tr>
</table>
</details>

**Read before relying on it:** part numbers are found by pattern, so check them in the **ECO Profile** tab, and a sign-off is a Jira status change, not an FDA Part 11 electronic signature. The full list is in [Known limitations](docs/LIMITATIONS.md).

## How it is built

Everything runs on Atlassian: no external servers, no third-party APIs, no data leaving your site.

<img src="docs/assets/architecture.svg" alt="Architecture: Jira, Rovo and MCP surfaces call the RippleGuard engine, which reads Atlassian data and stores results in Forge KVS" width="100%"/>

- **Zero egress.** There are no `permissions.external`, no remotes and no third-party APIs. AI runs on **Forge LLM** only, and every AI step has a deterministic fallback.
- **Permission-aware.**
  - The UI, agent and MCP call products with `api.asUser()`, so people only see what they can already open.
  - Background paths can't impersonate the user (the autopilot consumer, and the validator, which only reads sub-task status). They run as the app and **filter every result through Jira `permissions/check` and Confluence `permission/check`** for the initiating user.
- **Deterministic core, explainable AI.** Classification, risk, routing, delay, disposition and clause mapping are pure, unit-tested functions in [`src/domain`](src/domain). The LLM only writes prose.
- **Works on any site.** ECOs are detected by label, issue type or summary prefix. Part numbers use a configurable regex with a live tester. Issue types, sub-task types, spaces and service desks are discovered at runtime.
- **Degrades instead of failing.** If Confluence isn't installed, Teamwork Graph returns nothing, or the LLM is off, the result is a warning, never a broken screen.

<details>
<summary><b>How a change flows through the app</b></summary>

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
    RG-->>Eng: risk · delay · class · departments
    Eng->>ECO: Convert to official ECO
    Eng->>ECO: add label "rippleguard" (assign to @RippleGuard)
    ECO->>RG: trigger → queue → pipeline
    RG->>G: approval sub-tasks · SOP redlines · summary comment
    Eng->>Gate: transition to "Ready for Production"
    Gate-->>Eng: ⛔ Blocked: names every approval still open
    Note over ECO,Gate: approvers complete their sub-tasks
    Eng->>Gate: transition again
    Gate-->>Eng: ✅ Released, logged to the hash-chained ledger
    Eng->>RG: Publish audit report → Confluence
```

The label autopilot step has not been confirmed on a live site; the same steps work from the panel buttons.

</details>

<details>
<summary><b>Forge modules</b></summary>
<br/>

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

</details>

<details>
<summary><b>Project structure</b></summary>

```
manifest.yml                 Forge modules, scopes, resources
src/domain/                  Pure engine: extraction, risk, routing, disposition, compliance, ledger
src/services/                Jira, Confluence, JSM, Teamwork Graph, KVS, Forge LLM
src/handlers/                UI resolvers, Rovo actions and MCP, workflow validator, autopilot
static/ui/                   React 18 + Vite: issue panel and global page
demo/                        Browser preview with made-up data
skills/, resources/agent/    Rovo skill and agent prompt
test/                        Unit and integration tests; test/hard is the scored stress test
docs/                        Architecture, limitations, research, submission texts
```

</details>

### Rovo agent and MCP

Ask **@RippleGuard** *"What breaks if we replace BC-X200?"* or *"Is ENG-42 ready for production?"* (Rovo chat was not available on our test site, so this part is untested live.)

**MCP tools.** Enable them under Admin → Apps → Connected apps → RippleGuard → Tools, then connect at `https://mcp.atlassian.com/forge/<app-id>`.

| Tool | Input | Returns |
|---|---|---|
| `check-change-impact` | `partNumber` | `onHold`, controlling ECOs, risk, replacement part, recommendation |
| `list-active-eco-holds` | `limit?` | every part on an active ECO hold |
| `get-eco-gate-status` | `issueKey` | `ready` / `blocked`, pending approvals, reasons |
| `simulate-part-change` | `currentPart`, `proposedPart?`, `description?` | risk, delay, class, impacted SOPs, tickets, departments |

## Deploy it yourself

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

**Run the checks:**

```bash
npm test             # unit and integration tests
npm run smoke        # every service end to end on a simulated site
npm run test:hard    # stress test: odd ECO texts, outages, attempts to get around the gate
```

## Roadmap

- Marketplace listing
- Multi-level where-used index in Forge SQL
- Live stock quantities from Jira Assets
- Change-board meeting packet

## Codegeist 2026

**Category:** Apps for Specialized Industries (manufacturing and hardware engineering).

| Bonus | What RippleGuard uses |
|---|---|
| Atlassian MCP | `rovo:mcp` server with 4 read-only tools, 2 of them called live |
| Teamwork Graph | Approver workload (confirmed live) and linked-page discovery (runs, but found no pages on the sample data) |
| Rovo agents | `rovo:agent`, a reusable `rovo:skill` and 8 actions |

More: [Guide for judges](JUDGES.md) · [Architecture](docs/ARCHITECTURE.md) · [Limitations](docs/LIMITATIONS.md) · [Privacy](docs/submission/PRIVACY.md) · [Support](docs/submission/SUPPORT.md) · [Progress log](PROGRESS.md)

[MIT](LICENSE) © 2026 Ashpreet Singh Saini
