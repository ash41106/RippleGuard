# Devpost submission text

Paste each section into the matching Devpost field. Replace the `<...>` placeholders before submitting.

---

## Project name
RippleGuard

## Tagline (one line)
See the ripple before it hits the line: an ECO impact radar and production gate for hardware teams on Jira and Confluence.

## Category
Apps for Specialized Industries (Manufacturing & Hardware Engineering)

## Links
- Installation link: https://developer.atlassian.com/console/install/21f2c0b2-9edc-416d-9b7d-579d01ca8d5f?signature=AYABePKFObFCHRh3%2FgINmwszGfUAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBcI1oNJdrvRIPmEky71%2F8owAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJm2HdOhk%2Flo6hVdFAIBEIA7tC3gxtOK3MIfdjS9BlRTw%2BfGDLFKf5NmTTZOW4aIxhE5UN%2FghFD05ZkVssIdgc65oQtFW0jkX32NQZ4AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgE6L4vNoS88e62ve8u2Zy6mAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQM%2B2MCZEwoRFpqFzNqAgEQgDu90H0OwAWkqYfJGIqUZfFrII8YMnHyEUPCUp4kUDgJlnj%2BRUmCDAbRSdmMT921Ud5ZqikwIrID1i6hlQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAbpdFj6HRvkjtS859SF%2FYPIAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzCumwWmtNrSHo6My4CARCAO0XEQY%2Bcm5PDq4vLAExf%2BuNbgflDFWhlWq5wmTELPoFV73ZDvX3iOSKIciplG9ivieovtVEzOHWBTGQnAgAAAAAMAAAQAAAAAAAAAAAAAAAAANolykhF0RqG%2FvizTZGJU7%2F%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ782hPgV4vnMfjmUTNtFgbv2jtr9jdgw%2BOIdcAxXjac9Oc6FEkxbQO8Kv3JwWVitPx9UQIwphAGdzTVOz0%2FEzJano%3D&product=jira&product=confluence
- Demo video: https://youtu.be/5T0sHzvMTo4
- Source: https://github.com/ash41106/RippleGuard
- Guide for judges: https://github.com/ash41106/RippleGuard/blob/main/JUDGES.md

---

## Bonus prizes
- **Atlassian MCP:** the app exposes an MCP server (`rovo:mcp`) with 4 read-only tools. `check-change-impact` and `get-eco-gate-status` were called live from Claude Code and returned the correct hold and gate status.
- **Teamwork Graph:** `requestTeamworkGraph` reads pages linked to affected documents and each approver's open workload, which helps choose the approver.
- **Rovo agents:** `rovo:agent`, a reusable `rovo:skill` and 8 actions are built in. Not yet tested in live Rovo chat.

## How it meets the technical requirement
RippleGuard is a Forge app. It integrates Jira (issue panel, global page, workflow validator, sub-tasks), Confluence (search, redline comments, audit report), Jira Service Management (customer requests that mention the part), Teamwork Graph and Rovo/MCP. It runs on Forge functions, KVS and Forge LLM with no external servers.

---

## Inspiration
"Replace battery connector BC-X200 with BC-Y350." One line in a ticket. It touches an assembly SOP, an end-of-line test, a connector spec, a BOM, a 5,000-piece purchase order, a second ECO already changing the same part, and six departments that must sign off. Miss one and the line builds the wrong battery pack.

Design controls were the most-cited quality-system violation in 2024 FDA medical-device warning letters. Large companies buy PLM systems for this. Thousands of small and mid-size hardware teams (EV, medtech, robotics, contract manufacturers) keep their BOMs and SOPs in Confluence and their ECOs in Jira, and nothing links a change to what it affects. We built the missing link inside Atlassian.

## What it does
RippleGuard turns every proposed part change into an explainable impact radar inside the Jira issue.

- **Impact radar.** Finds the affected SOPs, specs and BOMs in Confluence, open supplier tickets in Jira and JSM, and any other open ECO touching the same part. Shows them as a force-directed graph you can click through.
- **Real change semantics.** Classifies the change by form, fit and function, Class I or II, and flags requalification (FAI, PPAP, design validation).
- **Explainable risk.** A 0–100 score where every point is a named factor with its reason, plus an estimated delay with its critical path.
- **Approver routing.** Creates one approval sub-task per department actually affected, with a named approver.
- **Hard production gate.** A Jira workflow validator refuses release while any approval is open and names who it is waiting on. Sign-offs are bound to the change revision, and separation of duties is on by default.
- **SOP redlines.** Posts a draft redline on each affected Confluence SOP: old part number struck through, new one in green, with the ratings and dimensions that need a manual check.
- **Disposition and effectivity.** Advice per stock location: use-as-is, use-up, rework, scrap or return-to-vendor.
- **Where-used tracing.** Follows the part up through sub-assemblies from BOM tables in Confluence or an imported CSV.
- **Audit pack.** One click publishes a Confluence report with a clause matrix (ISO 9001, ISO 13485, FDA QMSR, AS9100, IATF 16949) and a SHA-256 hash-chained ledger of every ECO event.
- **What-If Simulator.** Try a change before writing the ECO, then convert it with one click.
- **Rovo and MCP.** An @RippleGuard Rovo agent with a reusable skill and 8 actions. The agent has not been tested in live Rovo chat, which was not available on our site. 4 read-only tools are exposed through `rovo:mcp` (two checked live from Claude Code) so an ERP or purchasing bot can ask "is this part on hold?" before buying it.

## How we built it
- **Atlassian Forge**, Custom UI (React 18 + Vite) for the issue panel and the global page.
- **A pure domain engine** (`src/domain`): extraction, classification, risk, routing, delay, disposition, compliance mapping, redlines and the ledger are deterministic, unit-tested functions. The LLM only writes prose.
- **Forge LLM** (Claude Haiku 4.5) for the narrative summary, with a deterministic fallback.
- **Teamwork Graph** (`requestTeamworkGraph`) for approver workload and linked-page discovery.
- **Forge KVS** for analyses, part holds and the hash-chained ledger.
- **`jira:workflowValidator`** for the production gate, `rovo:agent`, `rovo:skill`, `rovo:mcp`, and a trigger plus queue for the label autopilot.
- **Zero egress.** No external permissions, no remotes, no third-party APIs. Everything runs on Atlassian.

## Challenges we ran into
- **Trust in the gate.** A strict-tester loop scored early versions at 54/100. Each round we closed a way around the gate: labels alone never count, sign-offs bind to the revision, the ECO author and anyone who edited the change cannot sign, rejected statuses block, and edits after sign-off make earlier approvals stale.
- **No impersonation for background work.** The autopilot and validator run as the app, so every result is filtered through the initiating user's Jira and Confluence permissions and fails closed.
- **Part numbers in the wild.** Real part numbers look like dates, lot numbers, package names and interface names. The extractor now handles formats from `1N4148` to `DIN933-M8x20` and ignores the look-alikes.
- **Live platform surprises.** Development and production installs share a name in the workflow-rule picker, issue events did not always reach the app, and some Teamwork Graph curated fields were missing. Each one now degrades to a warning instead of breaking.

## Accomplishments that we're proud of
- End to end in production on a real site: analysis, approvals, the gate blocking and then passing, redlines, the audit report and a 16-event verified ledger.
- 126 automated tests, including integration tests against an in-memory Jira, Confluence and KVS.
- Every risk point and every gate decision is explained in plain words.

## What we learned
- Change control is a trust problem more than a search problem: the gate is only worth something if nobody can quietly get around it.
- Forge's permission model shapes the architecture. Designing for "run as the app, filter as the user" early saved a rewrite.

## What's next for RippleGuard
- Marketplace listing.
- Multi-level where-used stored in Forge SQL.
- Jira Assets for live inventory quantities in disposition.
- A change-board meeting packet: agenda of pending ECOs with recommended decisions.
- Publishing part and ECO objects into Teamwork Graph with `graph:connector`.

## Built with
atlassian-forge, jira, confluence, jira-service-management, rovo, mcp, teamwork-graph, forge-llm, react, vite, d3, javascript, node.js
