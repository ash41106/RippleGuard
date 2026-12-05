# RippleGuard: Progress & Handover

> This is the living handover log. Anyone continuing the work should read it first, then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
> Hackathon: **Atlassian Codegeist 2026**. Track: *Apps for Specialized Industries* (Manufacturing & Hardware). Deadline **Dec 22, 2026, 12:00 PT**.
> Bonus prizes targeted: Rovo Agent, Atlassian MCP, Teamwork Graph, Marketplace.

## Status at a glance
| Area | Status |
|---|---|
| Research (Forge APIs, competitors, domain) | ✅ Done: see `docs/research/` |
| `manifest.yml` (validated with `@forge/manifest` validator, all 23 scopes verified) | ✅ Done |
| Architecture & contracts | ✅ Done: `docs/ARCHITECTURE.md` |
| Domain engine (`src/domain`) + unit tests | ⏳ In progress |
| Integration layer (`src/services`, `src/handlers`) | ⏳ In progress |
| Custom UI (`static/ui`) | ⏳ In progress |
| README / demo assets | ⏳ Pending |
| Deploy to a real site + test end to end | ⏳ Pending (needs `forge login`, see Handover) |

## Log
### 2026-12-05: Step 1 (foundation)
- Researched the current Forge platform. Verified against the CLI's bundled JSON schema and the SDK typings rather than relying on blog posts.
- Key decisions (and why):
  1. **There is no `rovo:agentConnector`.** It needs a self-hosted A2A server, which would break zero-egress. "Assign to @RippleGuard" is implemented with the native `rovo:agent`, the Jira label `rippleguard`, a product trigger, a queue consumer and the full pipeline. Admins can also turn on the agent's *Work item* surface where Rovo allows it.
  2. **The action module key is `action`**, not `rovo:action`. `rovo:mcp` exposes 4 read-only GET actions as MCP tools; write actions stay agent-only.
  3. **No `app.rovo` block.** It is documented, but it is absent from the CLI 16 manifest schema, so adding it fails validation. Add it once the schema accepts it. It becomes mandatory for `rovo:mcp` and `rovo:skill` apps from **Jan 5, 2027**.
  4. **Scope impersonation (`allowImpersonation`) is "not yet supported"** in the schema. Paths with no user context (autopilot consumer, validator) run as the app and **filter results by the initiating user's permissions** (Jira `permissions/check`, Confluence `permission/check`).
  5. **Teamwork Graph uses curated queries only.** Raw Cypher is blocked for new apps. Each query is defensive: an empty result or an error becomes a warning, never a crash.
  6. **`@forge/kvs`** is used for config, analyses, part holds, sample-data manifest and the **SHA-256 hash-chained audit ledger**.
  7. **Forge LLM (`claude-haiku-5-5`)** is used only for narratives, with a deterministic template fallback.
- Function keys must be ≤ 23 characters. Action descriptions must be ≤ 255 characters. SKILL.md `allowed-tools` must be a space-delimited string. All three were learned from the validator.

## Handover: how to continue
1. **Toolchain.** Forge CLI 16 needs **Node ≥ 22.23.4** (this machine has 22.17). Upgrade Node, then run `npm i -g @forge/cli@latest`.
2. **Log in.** Run `forge login` with an Atlassian API token from https://id.atlassian.com/manage-profile/security/api-tokens.
3. **Register.** Run `forge register`. It replaces the placeholder `app.id` in `manifest.yml`.
4. **Build, deploy and install.**
   ```bash
   npm install && npm run ui:install && npm run build
   forge deploy -e development
   forge install -e development --site <your-site>.atlassian.net --product jira
   forge install -e development --site <your-site>.atlassian.net --product confluence
   ```
5. **Validate the manifest without logging in:**
   ```bash
   node -e "require('<global node_modules>/@forge/cli/node_modules/@forge/manifest').validate(false,'manifest.yml').then(r=>console.log(r))"
   ```
6. **Things that are UNVERIFIED and must be tested on a live site:** see "Open risks" below.

## Open risks / TODO
- [ ] Check that the TWG curated field names (`jiraWorkItem`, `confluencePageLinkedConfluencePages`, `atlassianUserAssignedJiraWorkItems`) return data on the test site. Use the panel's Diagnostics for this.
- [ ] Check whether a Forge `rovo:agent` gets the Jira "Work item" surface toggle.
- [ ] Test the workflow validator in the new workflow editor (company-managed and team-managed projects).
- [ ] Forge LLM usage is billed to the developer. Keep `ai.narratives` switchable in Settings.
