# RippleGuard Privacy Policy

_Last updated: 20 December 2026_

RippleGuard is an Atlassian Forge app for Jira and Confluence Cloud. This policy explains what data it handles and where that data goes.

## Summary
RippleGuard **runs on Atlassian**. It has no external servers, and makes no calls outside Atlassian. The developer has no access to the app's stored data, but can read the app's operational logs (see Sharing).

## What data RippleGuard reads
When someone uses the app, it reads, with that person's permissions or, for background tasks, filtered by them:
- Jira issues: summaries, descriptions, statuses, labels, sub-tasks and assignees of change orders and related tickets.
- Confluence pages that mention affected part numbers (SOPs, specs, BOMs).
- Jira Service Management requests that mention affected part numbers, if JSM is installed.
- Teamwork Graph data: work items assigned to proposed approvers and pages linked from affected pages.
- User account IDs and display names of approvers.

## What data RippleGuard stores
In Forge storage on Atlassian's infrastructure, within your site's installation:
- App settings.
- Analysis results for each change order.
- Part holds.
- The hash-chained audit ledger of change-order events.
- Records of the redlines and reports it created.

It also writes to your Jira and Confluence: approval sub-tasks, comments, issue properties, redline comments on SOPs and audit-report pages.

## AI
Narrative summaries are produced with **Forge LLM**, which Atlassian hosts. Prompts and responses are not sent to any third party by RippleGuard. An administrator can turn AI summaries off in Settings; the app then uses a fixed template.

## Sharing
RippleGuard does not sell, share or transfer data to anyone. It sends no analytics or telemetry to the developer. The app writes operational logs to Atlassian's Forge logging. The developer can read these to fix problems. They contain technical details such as issue keys, user account IDs, counts, timings and error messages, and sample-page titles if loading sample data fails.

## Retention and deletion
Data in Forge storage stays until an administrator uses Reset in the app or uninstalls the app. On uninstall, Atlassian deletes the app's Forge storage according to its Forge data-retention rules. Content RippleGuard wrote into Jira and Confluence remains there as ordinary issues, comments and pages, and you can delete it like any other content.

## Data residency
Forge storage follows Atlassian's data-residency settings for your site where Forge supports them.

## Contact
Questions about this policy: open an issue at https://github.com/ash41106/RippleGuard/issues.
