# RippleGuard: Demo Video Script (target 3:00, under the 5:00 limit)

> Judges score Presentation at 20%: "Does the video clearly demonstrate the project working end-to-end? Does the pitch communicate what problem is solved, who it's for, and why it matters?"
> Rule from the submission guide: **show both a blocked case and a passing case.**
>
> **Only show what works on the live site.** The core script below uses only features verified in production on 9 and 20 December 2026. The optional scenes at the end may go in only after you have clicked through them live.

## Core script (verified live)

| Time | Scene | What to show / say |
|---|---|---|
| 0:00–0:20 | **Hook** | Title card. Say: *"A three-millimetre connector change. Two SOPs, a 5,000-piece purchase order, a conflicting ECO and four approvers. Miss one and the line builds the wrong battery pack."* On screen: ECOs consume 1/3–1/2 of engineering capacity (INSEAD); design controls were the most-cited finding in 2024 FDA device warning letters. |
| 0:20–0:35 | **Who it's for** | Small and mid-size hardware teams (EV, medtech, robotics, contract manufacturers) with BOMs and SOPs in Confluence and ECOs in Jira, and no six-figure PLM. *Runs on Atlassian: no data leaves the site.* |
| 0:35–1:20 | **Impact analysis** (ENG-3) | Click *Re-run analysis*. Show the radar: red SOPs, yellow supplier order, blue approvers, purple conflicting ECO. Scroll to *Used in higher assemblies* (ES-300) and the Teamwork Graph source. Switch to Risk: score 100, Class I, each factor with its reason. Point at the AI summary. |
| 1:20–1:45 | **Gate: blocked** (ENG-3) | Move ENG-3 from *In Progress* to *Done*. Jira shows "Transition failed" and names the six departments. Say: *"Old or copied approvals don't count."* |
| 1:45–2:10 | **Gate: passed** (ENG-10) | Say: *"This ECO was signed and released earlier."* Open *Approvals & Gate*: "Release gate open", 6 of 6 approved by an independent approver; the author's own sign-off would not count. |
| 2:10–2:25 | **SOP redline** (Confluence) | SOP-ASM-014, the comment for **ENG-10**: old part struck through in red, new part in green. |
| 2:25–2:45 | **Audit trail** (ENG-10) | *Compliance & Audit*: clause matrix all MET, "Chain intact (16 events)"; scroll from gate blocked to sign-offs to gate passed. Then the published report in Confluence. |
| 2:45–3:00 | **Close** | Architecture slide: Forge, Rovo agent + skill, MCP, Teamwork Graph, workflow validator, Forge LLM, KVS, zero egress. *"RippleGuard: see the ripple before it hits the line."* |

## Optional scenes (only after a live click-through)

| Scene | Check first | Replace or add |
|---|---|---|
| **What-If Simulator** (~25 s): BC-X200 → BC-Y350, tick fit and function, show risk, delay, class; *Convert to official ECO*. | Runs on the live global page and the convert button creates an issue. | Insert before *Impact analysis*. |
| **Label autopilot** (~15 s): add the `rippleguard` label; approvals and a summary comment appear. | `trigger.event` shows in `forge logs -e production`. | Add after *Gate: blocked*. |
| **Rovo chat** (~15 s): *"@RippleGuard what breaks if we replace BC-X200?"* | Rovo chat opens on the site and the agent answers. | Add after *Gate: blocked*. |
| **MCP** (~10 s): an external client calls `check-change-impact` → *"ON HOLD until ENG-42 releases."* | The tool is enabled and answers from a real MCP client. | Add before *Close*. |

If none of the optional scenes is verified, say once in the close: *"RippleGuard also ships a Rovo agent and an MCP server for ERP and purchasing bots."* Show the manifest or the Rovo agent listing, not a mocked chat.

## Recording tips
- Use 1080p, browser zoom at 110%, dark mode for the radar shots and light mode for Confluence.
- Do not show Portfolio or Part Hold Lookup: `RCA-88` (a report number) is wrongly listed as a held part until the next fix.
- Leave ENG-3 in *In Progress*, and press nothing but tabs on ENG-10.
- Add captions; judges often watch without sound.

## Setup note for the demo
Uses two sample ECOs on the live site: **ENG-3** (open, blocked) and **ENG-10** (signed by a second account and released on 9 December). No new tickets are needed. Before recording, move ENG-3 to *Done* once to confirm that the gate still blocks it.
