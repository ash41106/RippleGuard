# RippleGuard: Demo Video Script (target 3:00, under the 5:00 limit)

> Judges score Presentation at 20%: "Does the video clearly demonstrate the project working end-to-end? Does the pitch communicate what problem is solved, who it's for, and why it matters?"
> Rule from the submission guide: **show both a blocked case and a passing case.**
>
> **Only show what works on the live site.** The core script below uses only features verified in production on 9 December 2026. The optional scenes at the end may go in only after you have clicked through them live.

## Core script (verified live)

| Time | Scene | What to show / say |
|---|---|---|
| 0:00–0:20 | **Hook** | Title card. Say: *"A three-millimetre connector change. Two SOPs, a 5,000-piece purchase order, a conflicting ECO and four approvers. Miss one and the line builds the wrong battery pack."* On screen: ECOs consume 1/3–1/2 of engineering capacity (INSEAD); design controls were the most-cited finding in 2024 FDA device warning letters. |
| 0:20–0:35 | **Who it's for** | Small and mid-size hardware teams (EV, medtech, robotics, contract manufacturers) with BOMs and SOPs in Confluence and ECOs in Jira, and no six-figure PLM. *Runs on Atlassian: no data leaves the site.* |
| 0:35–1:20 | **Impact analysis** | Open the sample ECO and click *Run impact analysis*. Show the radar: red SOPs, yellow supplier ticket, blue approvers, purple conflicting ECO. Switch to Risk: score 100, Class I, each factor with its reason. Show Disposition briefly. Point at the AI summary. |
| 1:20–1:45 | **Approvals** | Click *Create approvals*: one sub-task per department, each with a named approver. |
| 1:45–2:05 | **Gate: blocked** | Try to move the ECO to *Done*. Jira refuses and names the departments still pending. |
| 2:05–2:20 | **SOP redline** | Click *Post SOP redlines*, open the SOP in Confluence: old spec struck through in red, new spec in green. |
| 2:20–2:45 | **Gate: passing + audit** | (Pre-recorded cut) the second account signs the sub-tasks. Move to *Done*: it passes. Click *Publish audit report*: clause matrix all MET, ledger "Chain intact". |
| 2:45–3:00 | **Close** | Architecture slide: Forge, Rovo agent + skill, MCP, Teamwork Graph, workflow validator, Forge LLM, KVS, zero egress. *"RippleGuard: see the ripple before it hits the line."* |

## Optional scenes (only after a live click-through)

| Scene | Check first | Replace or add |
|---|---|---|
| **What-If Simulator** (~25 s): BC-X200 → BC-Y350, tick fit and function, show risk, delay, class; *Convert to official ECO*. | Runs on the live global page and the convert button creates an issue. | Insert before *Impact analysis*. |
| **Where-used** (~10 s): the "Used in" card shows the assemblies that contain the part. | A Confluence BOM page or CSV import feeds it on the live site. | Add to *Impact analysis*. |
| **Label autopilot** (~15 s): add the `rippleguard` label; approvals and a summary comment appear. | `trigger.event` shows in `forge logs -e production`. | Replace the manual *Create approvals* click. |
| **Rovo chat** (~15 s): *"@RippleGuard what breaks if we replace BC-X200?"* | Rovo chat opens on the site and the agent answers. | Add after *Gate: blocked*. |
| **MCP** (~10 s): an external client calls `check-change-impact` → *"ON HOLD until ENG-42 releases."* | The tool is enabled and answers from a real MCP client. | Add before *Close*. |

If none of the optional scenes is verified, say once in the close: *"RippleGuard also ships a Rovo agent and an MCP server for ERP and purchasing bots."* Show the manifest or the Rovo agent listing, not a mocked chat.

## Recording tips
- Use 1080p, browser zoom at 110%, dark mode for the radar shots and light mode for Confluence.
- Pre-seed the sample data once, and record the approver sign-off separately so it isn't slow on camera.
- Add captions; judges often watch without sound.

## Setup note for the demo
The gate enforces separation of duties. Before recording, either configure department approvers in Settings, or use two accounts: one reports the ECO and another signs the approval sub-tasks. A single account cannot approve its own ECO. Also make sure the *RippleGuard production gate* validator from the **production** install (not the Dev one) is attached to the ECO workflow's transition to Done.
