---
name: eco-impact-triage
description: Triage an Engineering Change Order (ECO) for manufacturing and hardware teams. Use when someone proposes replacing or modifying a part, asks what a change affects, or asks if an ECO can be released. Requires the RippleGuard app on the Jira site.
allowed-tools: analyze-eco-impact simulate-part-change check-change-impact get-eco-gate-status create-eco-approvals
---

# ECO impact triage

Follow these steps in order. Never invent part numbers, SOP titles, ticket keys or people. Report only what the tools return.

## 1. Find out what is changing
- If the user is on an ECO work item or names one (for example `ENG-42`), go to step 3.
- If the user describes a change but no ticket exists yet, go to step 2.
- If the user only names a part number and asks whether it is safe to use or buy, call **check-change-impact** with `partNumber`. Report any active hold, the controlling ECO and its gate state.

## 2. What-if simulation (nothing is written)
Call **simulate-part-change** with `currentPart`, plus `proposedPart` and `description` when they are known. Present the results in this order:
1. Risk score and band, with the top 3 factors and the points each one added.
2. Estimated delay in days and the critical path.
3. Change class (I or II) and why.
4. Affected SOPs and work instructions, and open supplier tickets.
5. Required departments.

Offer to turn the simulation into an official ECO from the RippleGuard page in Jira.

## 3. Full analysis of an ECO
Call **analyze-eco-impact** with `issueKey`. Summarise:
- the blast radius (counts of SOPs, supplier tickets, conflicting ECOs, approvers)
- the risk factors
- the suggested inventory disposition

Point out any conflicting ECO that touches the same part. That is the highest-value warning.

## 4. Route approvals
Call **create-eco-approvals** only after an analysis exists and the user agrees. It is idempotent, so calling it again reuses existing sub-tasks. If the ECO was edited since the analysis, it asks for a new analysis first; sign-offs for the old revision are then superseded.

## 5. Release readiness
Call **get-eco-gate-status** with `issueKey`. If the ECO is blocked, list each outstanding approval with its department, assignee and state (pending, rejected or invalid), and give every blocking reason verbatim. Never suggest a way around the gate.

## Tone
- Be concise and engineering-grade.
- Use the terms ECO, ECR, form/fit/function (FFF), effectivity and disposition correctly.
- Always remind the user that compliance clause references must be verified against their own QMS.
