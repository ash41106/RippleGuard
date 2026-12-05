# RippleGuard: Competitive and Domain Brief (researched 2026-12-05)

## Codegeist 2026 facts
- **Deadline:** Dec 22, 2026, 12:00 PM PT.
- **Judging:** Jan 5 – Feb 3, 2027.
- **Track:** Specialized Industries.
- **Bonus prizes we target:** Rovo Agent, MCP, Teamwork Graph and Marketplace.
- **Submission guide advice:** "Demo both a successful and a blocked case using synthetic data." Also: "A polished video cannot rescue an inaccessible install."

## Patterns among past winners
**2025 winners:**
- **Specialized Industries:** FleetOps (JSM with Assets and Rovo) won 1st, YardMaster 2nd, and *Compliant Workflows for Jira* 3rd. The last one audits workflows and generates audit reports.
- **Runs on Atlassian bonus:** Immutable Ledger for Jira and Manufacturing 3D Visualizer.

**2024 winners:**
- Compass Whiteboard (a dependency map) won 1st.
- Runbook Rabbit (runbooks surfaced by Rovo in JSM) also won.

**What winning entries had in common:**
- **One narrow, painful workflow, end to end, inside Atlassian.** That beats a broad platform.
- **A visualisation of dependencies or ripple effects.**
- **AI with a human in the loop.** Explainable output, not a black box.
- **Zero egress.**
- **Rovo agents and actions.**

**What this means for RippleGuard:** judges have already seen "audit trail" and "compliance report". Our differentiators have to be *product change semantics*:
- the FFF / Class I-II classification
- where-used analysis
- inventory disposition and effectivity
- conflicting-ECO detection
- an explainable risk score
- a hard gate, demonstrated both blocking and passing

## Competitors and where they fall short
| Competitor | What it does | Where it falls short |
|---|---|---|
| PLM connectors (OpsHub Windchill/Aras, TECHNIA, PROSTEP Arena) | Sync fields only | No impact reasoning. Not aware of Confluence SOPs. Require a six-figure PLM. Send data out by design. |
| SoftComply, Ketryx | Medtech QMS, risk registers, Part 11 | Built around risk registers. Ketryx is an external SaaS. Sales-led. Aimed at software medtech. |
| R4J, Xray | Requirement and test traceability | No parts, BOMs, effectivity, disposition or supplier impact. |
| JSM change management | ITIL change for IT | No FFF, no where-used, no disposition. |
| BOM-in-Jira apps | — | None found on Forge. Community threads ask for ECO/BOM approvals in Jira and get no answer. |

**The white space:** small and mid-size hardware teams (startups, contract manufacturers, medtech before PLM) run their BOMs and SOPs in Confluence and their ECOs as Jira tickets. Nothing gives them impact analysis across Confluence and JSM with explained risk, gated transitions and zero egress.

## Domain model used by RippleGuard
**Change documents**
- **ECR:** the request.
- **ECO:** the authorised order (what changes, effectivity, disposition).
- **ECN:** the release notice.

**Change classes**
- **Class I (major):** affects form, fit or function, interchangeability, safety, cost or schedule. Needs a new part number if not interchangeable, and often customer approval.
- **Class II (minor):** documentation or drafting changes.

**Effectivity types:** date, serial, lot, use-up, immediate/retrofit.

**Disposition per stock location** (stores, WIP, finished goods, supplier, field):
- use-as-is
- rework
- scrap
- return to vendor (RTV)
- use-up

**Re-qualification triggers**
- **FAI (AS9102):** required after a change to form, fit or function, process, tooling or source.
- **PPAP (automotive):** resubmission is required after a design or process change.

**Typical approvers by change type**
| Change type | Approvers |
|---|---|
| Documentation only | Design owner, Document Control |
| Material or spec change affecting FFF | Design, Quality, Manufacturing Engineering, Procurement, Compliance |
| Supplier change | Procurement or Supplier Quality, Quality, Design |
| Process change | Manufacturing Engineering, Quality (FAI/PPAP), Production |
| Safety-critical | Safety or Regulatory, Quality; plus the customer for Class I |
| Cost over threshold | Finance or Operations |

**Clause anchors** (the app tells users to verify these against their own QMS):
- **ISO 9001:2015:** 6.3, 8.3.6, 8.5.6, 7.5.3
- **ISO 13485:2016:** 7.3.9, 4.2.4/4.2.5, 7.4, 8.3
- **FDA QMSR:** effective Feb 2, 2026. 21 CFR 820 now incorporates ISO 13485 by reference.
- **AS9100D:** 8.5.6
- **IATF 16949:** 8.5.6.1

## Stats for the pitch (use the conservative versions)
| Figure | Source | Caveat |
|---|---|---|
| ECOs consume 1/3 to 1/2 of engineering capacity | INSEAD (Loch & Terwiesch) | Older research |
| ECO cost: median 10% of total NPD cost | APQC, 325 companies | — |
| A late change costs 5–10x more | — | — |
| Design controls were the most-cited QSR violation in 2024 medical-device warning letters | Covington annual summary | — |
| A July 2026 FDA warning letter cites valve changes made without ECOs | FDA | — |

**Do not use:** "minor ECO 4 days / major 142 days" or "$5k–$50k per ECO". Neither has a primary source.
