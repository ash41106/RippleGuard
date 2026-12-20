# Guide for judges

RippleGuard shows what an engineering change affects, and stops Jira from releasing it until the right people have approved.

**Words used here:** an **ECO** is an engineering change order, the ticket that asks for a part change. An **SOP** is the work instruction the factory follows. A **BOM** is a product's parts list.

## 2 minutes: click through the interface

```bash
npm install
npm run demo
```

Open http://localhost:4173 and follow the eight steps on the left. This is the app's real interface with made-up data; it does not talk to Jira.

## 10 minutes: use it on your own site

You need a Jira and Confluence Cloud site where you are an admin.

1. Install RippleGuard on **both** Jira and Confluence from the installation link in the Devpost entry. The Teamwork Graph permissions need an organisation admin's approval.
2. Open **Apps → RippleGuard → Sample Data**, choose a Jira project and a Confluence space, and click **Load sample data**.
3. Open the new ECO, *"Replace battery connector BC-X200 with BC-Y350 on ES-300 pack"*.
4. In the **RippleGuard Impact Radar** panel, click **Run impact analysis**.

**Look for:** 4 documents, 1 supplier order, 1 conflicting ECO, and a reason beside every risk point.

### See the gate block a release

Jira needs the rule added to a workflow once:

1. Go to **Project settings → Workflows** and edit the workflow.
2. Select the transition to *Done*.
3. Add a rule: **Validate details → RippleGuard production gate**, then publish the workflow.
4. Move the ECO to *Done*. Jira refuses and names the missing approvals.

### See the gate open

You cannot approve a change you raised, and one person cannot sign for several departments unless an admin has named them as the approver. On your own, pick one:

- **With a second account (recommended):** in **Settings → Departments & approvers**, name that account as approver for each department. Click **Create approvals**, then complete the sub-tasks as that account.
- **Alone:** in **Settings**, turn off the independent-approver rule under *Approval policy* and name yourself as approver for each department. Create and complete the approvals.

Then move the ECO to *Done* again.

### Then try

- **Post SOP redlines**, and open *SOP-ASM-014* in Confluence.
- Edit that SOP and refresh the ECO. Release is held until you re-run the analysis.
- **Publish audit report**, and check **Chain intact** under *Compliance & Audit*.
- **What-If Simulator**, with a change of your own.

When you finish, **Sample Data → Reset** removes the sample items.

## Where to look in the code

| Judging question | Start here |
|---|---|
| How does the gate decide? | [`src/handlers/validator.js`](src/handlers/validator.js), [`src/services/approvalsService.js`](src/services/approvalsService.js) |
| How is risk scored? | [`src/domain/risk.js`](src/domain/risk.js) |
| What does AI do? | Writes the summary only: [`src/services/llm.js`](src/services/llm.js) |
| Where is Teamwork Graph used? | [`src/services/teamworkGraph.js`](src/services/teamworkGraph.js) |
| What can MCP clients call? | [`src/handlers/actions.js`](src/handlers/actions.js) and `rovo:mcp` in [`manifest.yml`](manifest.yml) |
| Is it tested? | [`test/`](test), run by CI on every push |

## What we have not confirmed live

Rovo chat, the `simulate-part-change` and `list-active-eco-holds` MCP tools, the label autopilot and attachment search. All are built, but we could not confirm them on our live site. See [Known limitations](docs/LIMITATIONS.md).
