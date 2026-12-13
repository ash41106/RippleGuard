# RippleGuard Support

## Get help
- **Report a problem or ask a question:** open an issue at https://github.com/ash41106/RippleGuard/issues
- **Response time:** we aim to reply within 2 business days.
- Please include: your Jira issue key (not its contents), what you clicked, what you expected, and the message you saw. Do not post confidential part or customer data.

## Before you write
1. **Open Apps → RippleGuard → Sample Data → Diagnostics.** It checks Jira, Confluence, JSM, Teamwork Graph and Forge LLM, and shows the exact error for anything red.
2. **The gate does nothing?** A Jira admin must attach the *RippleGuard production gate* validator to the release transition (Project settings → Workflows → transition → Validate details). If two "RippleGuard" entries appear, pick the production one.
3. **Can't sign an approval?** Separation of duties is on by default: the ECO reporter cannot sign, only the task's assignee or a configured department approver can. Set approvers in Settings.
4. **Approvals were reset?** Changing the structured ECO fields (parts, form/fit/function, safety, regulatory, effectivity) makes earlier sign-offs stale. Re-run the analysis, then create approvals again.
5. **A part number isn't recognised?** Adjust the part-number pattern in Settings and check it with the live tester.
6. **A part is still on hold after its ECO was deleted?** An administrator can lift it in Part Hold Lookup.

## Documentation
https://github.com/ash41106/RippleGuard#readme

## Privacy
See [PRIVACY.md](PRIVACY.md).
