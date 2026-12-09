# Live screenshots to capture

Save each file in `docs/assets/screens/live/` with exactly this name. Use the production app (not the entry tagged *Dev*).

| File | Where | What must be visible |
|---|---|---|
| `panel-summary.png` | ECO issue → RippleGuard Impact Radar panel | Risk score, Class I, the summary with its **AI** badge, affected documents |
| `gate-blocked.png` | Move an ECO with open approvals to *Done* | The error message naming the pending approvals |
| `approvals-signed.png` | Panel → Approvals & Gate | All departments **APPROVED** |
| `sop-redline.png` | Confluence → an affected SOP | The redline comment, old spec struck and new spec shown |
| `audit-report.png` | Confluence → the *ECO Audit Report* page | The compliance table with all rows **MET** |
| `ledger.png` | Panel → Compliance & Audit | **Chain intact** and the `ECO_RELEASED` event |

Before saving:
- Crop to the app. Leave out the browser address bar, profile photos, email addresses and other people's names.
- Use light mode and a window about 1400 px wide.

When all six files are in place, open `README.md`, find the comment starting `<!-- Live screenshots`, and delete that line and the matching `-->` line.
