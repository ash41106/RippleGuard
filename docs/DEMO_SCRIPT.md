# RippleGuard: Demo Video Script (target 4:30, under the 5:00 limit)

> Judges score Presentation at 20%: "Does the video clearly demonstrate the project working end-to-end? Does the pitch communicate what problem is solved, who it's for, and why it matters?"
> Rule from the submission guide: **show both a blocked case and a passing case.**

| Time | Scene | What to show / say |
|---|---|---|
| 0:00–0:25 | **Hook** | Title card with the ripple animation. Say: *"A three-millimetre connector change. Two SOPs, a 5,000-piece purchase order, a conflicting ECO and four approvers. Miss one and the line builds the wrong battery pack."* Add the stats: ECOs consume 1/3–1/2 of engineering capacity (INSEAD); design controls are the most-cited FDA warning-letter finding (2024). |
| 0:25–0:45 | **Who it's for** | Small and mid-size hardware teams (EV, medtech, robotics, contract manufacturers) that run BOMs and SOPs in Confluence and ECOs in Jira, without a six-figure PLM. Zero egress: *Runs on Atlassian*. |
| 0:45–1:10 | **1-click onboarding** | Global page → Sample Data → choose project and space → *Load sample data*. Diagnostics turn green. |
| 1:10–1:50 | **What-If Simulator** | Type BC-X200 → BC-Y350 and tick "fit" and "function". Show risk 78/100, ~19 days of delay, Class I, departments, graph. Say *"No tickets, no notifications: sandbox."* Then click **Convert to official ECO**. |
| 1:50–2:40 | **Impact Radar (issue panel)** | Open the ECO and *Run impact analysis*. Show the ripple graph: red SOPs, yellow PO, blue approvers, purple conflicting ECO alert. Click an SOP node and it opens in Confluence. Show the Risk tab's explainable factors and the Disposition tab: scrap 5,000 at supplier → RTV, use-up stores. |
| 2:40–3:10 | **Hard gate: blocked** | Try to transition to *Ready for Production*. Jira refuses: "Blocked by RippleGuard: Quality (Priya), Procurement (Marco), Safety (Dana) pending." |
| 3:10–3:40 | **@RippleGuard Rovo agent** | Assign by adding the `rippleguard` label, or open Rovo chat and ask *"What breaks if we replace BC-X200?"*. The agent creates the approval sub-tasks and posts a redline comment on SOP-ASM-014 (old spec struck through in red, new in green). |
| 3:40–4:00 | **MCP** | Rovo Studio agent / external client calls `check-change-impact` with BC-X200 → *"ON HOLD: do not purchase until ENG-42 releases."* An ERP or purchasing bot can no longer buy obsolete parts. |
| 4:00–4:20 | **Gate: passing + audit** | Complete the approvals, transition successfully, then *Publish audit report*: a Confluence page with clause matrix and the SHA-256 hash-chained ledger ("Chain intact ✓"). |
| 4:20–4:30 | **Close** | Show the architecture slide: Forge, Rovo agent, skill, MCP, Teamwork Graph, workflow validator, Forge LLM, KVS, with zero egress. Close on *"RippleGuard: see the ripple before it hits the line."* |

## Recording tips
- Use 1080p, browser zoom at 110%, dark mode for the radar shots and light mode for Confluence.
- Pre-seed the sample data once, and record the seed step separately so it isn't slow on camera.
- Add captions; judges often watch without sound.


## Setup note for the demo
The gate enforces separation of duties. Before recording, either configure department approvers in Settings, or use two accounts: one reports the ECO and another signs the approval sub-tasks. A single account cannot approve its own ECO. Also make sure the *RippleGuard production gate* validator is attached to the ECO workflow's transition to Done.
