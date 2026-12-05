# Forge Platform Reference (verified 2026-12-05)

Sources: developer.atlassian.com docs + the JSON schema bundled in `@forge/cli` 14.2.0
(`@forge/manifest/out/schema/manifest-schema.json`) + typings of `@forge/api` 8.5.1, `@forge/llm` 1.1.0, `@forge/kvs` 2.1.3.

## Facts verified directly against the CLI schema / SDK typings
| Item | Verified shape |
|---|---|
| `rovo:agent` | `key, name(≤30), prompt (inline or resource:), description, icon, conversationStarters[≤85 chars], actions[], skills[], followUpPrompt` |
| `action` (NOT `rovo:action`) | `key, name, function, actionVerb (GET/CREATE/UPDATE/DELETE/TRIGGER), description, inputs{name:{title,type,required,description}}` (max 10 inputs) |
| `rovo:mcp` | `key, name(≤30), tools[]` – tools are **action keys**; max one per app; max 50 tools |
| `rovo:skill` | `key, source.dir` (dir contains `SKILL.md`), `dependencies.tools[]` (action keys) |
| `rovo:agentConnector` | A2A JSON-RPC bridge to a **self-hosted remote agent** (`remotes:`) – violates zero-egress, deliberately NOT used |
| `jira:workflowValidator` | `key, name, description, function` **or** `expression`, `projectTypes[company-managed, team-managed]` |
| `llm` | `key, model: [claude]` |
| `graph:connector` | ingests *external* objects only (not Atlassian-native data) |
| runtime | `nodejs20.x / nodejs22.x / nodejs24.x`, `architecture: x86_64/arm64`, `memoryMB 128–1024` |
| `app` keys in CLI 14.2 schema | `description,id,runtime,compatibility,access,licensing,features,connect,storage,package` (`app.rovo` documented, check with lint) |
| `api.asUser().requestTeamworkGraph(query, variables, operationName)` | POST `/graphql/twg`, adds `X-Query-Context` = context ARI |
| `@forge/llm` `chat({model, messages, max_completion_tokens, tools, tool_choice})` | returns `{choices:[{message:{content, tool_calls}}], usage}` |

## Rovo action handler
```js
export async function handler(payload, context) {
  // payload = { ...inputs, context: { cloudId, moduleKey, jira: { issueKey, issueId, projectKey, ... } } }
  // context.accountId = invoking user
  return { ... } // string or JSON
}
```
Inputs are LLM-extracted, so validate them. The `payload.context.jira.issueKey` value is deterministic; prefer it.

## Workflow validator (function)
Args: `{ issue:{id,key}, configuration?, context:{cloudId}, user:{accountId}, transition:{from?:{id}, to:{id}}, modifiedFields }`
Return `{ result: boolean, errorMessage?: string }`.

## Teamwork Graph
- New apps cannot use raw `cypherQuery`. They use **curated fields** (`jiraWorkItem(id: ARI)`, `jiraWorkItemComments`, `confluencePageLinkedConfluencePages`, `atlassianUserAssignedJiraWorkItems`, `jiraWorkItemLinkedExternalPullRequests`, `jiraWorkItemGoals`) or **persisted Cypher** (register once and get a `queryKey`, then run `customQuery`).
- Granular read scopes look like `read:graph:issue:jira`, `read:graph:page:confluence`, `read:graph:user:atlassian`. **If a scope is missing, the query returns empty results instead of an error.**
- Use `query { echo(myString:"hi") }` as the connectivity probe.
- ARI formats: `ari:cloud:jira:{cloudId}:issue/{issueId}` and `ari:cloud:confluence:{cloudId}:page/{pageId}`.

## Product REST (all via `route` tag)
- Jira search: `POST /rest/api/3/search/jql` (the old `/search` endpoint is being removed).
- Confluence v2 pages: `POST /wiki/api/v2/pages`. Footer comments: `/wiki/api/v2/footer-comments`. CQL search uses v1 only: `/wiki/rest/api/search?cql=`.
- JSM request: `POST /rest/servicedeskapi/request`. It needs `write:servicedesk-request`.

## Assignable agents
- Native route: in the agent's Configuration, open Surfaces and turn on **Work item** (the admin toggle). Not yet verified for Forge `rovo:agent`, so test it on the site.
- Because of that, RippleGuard also ships a deterministic zero-egress "assignment": adding the label `rippleguard` (or running it from the panel or agent) fires a product trigger. The trigger enqueues an async event, and the consumer runs the full pipeline **as the triggering user**.

## Storage
`@forge/kvs`: use `kvs.get/set/delete` and `kvs.query().where('key', WhereConditions.beginsWith(p)).limit(n).cursor(c).getMany()`. Queries are eventually consistent. `null` values are not allowed.

## Forge LLM
Models: `claude-haiku-5-5`, `claude-sonnet-5-5`, … Do not send `temperature` and `top_p` together. Adding the module forces a major version upgrade. Usage is billed to the developer in credits.
