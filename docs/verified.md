# Verified platform facts

What we checked live or in the official docs, with dates. Every design decision that depends on
Forge, Rovo, MCP or the Teamwork Graph should point at a line here.

## Setup (9 Dec 2026)

| Fact | How we know |
| --- | --- |
| `forge register` needs the account to be in a **Developer Space**; without one it fails. `developer-spaces list --json` prints `[]` when you are in none. | Live, CLI 16.1.0 |
| App registered: `ari:cloud:ecosystem::app/bc746c7d-ea02-4923-90db-b8e49ec83118` | `manifest.yml` |
| `register` rewraps long YAML strings in `manifest.yml`; harmless | Live diff |
| `forge install --non-interactive` needs `-e <environment>`; `setup.sh` now passes `-e development` | Live (`[MISSING_INPUT]`) |
| Deployed to development (22:08 IST) and installed in Jira on the demo site `one-atlas-dzhu.atlassian.net` | `forge deploy list`, `forge install` |
| `forge lint`: 0 errors, 1 warning: `app.rovo` is required for `rovo:mcp` apps from 5 Jan 2027 | Live |
| The CLI's `non-interactive` setting defaults to `auto`: commands run by a coding agent get no prompts | `forge settings list` |

## From the docs (9 Dec 2026)

| Fact | Source |
| --- | --- |
| Action functions (Rovo agent actions and `rovo:mcp` tools) may run 55 s | Forge invocation limits |
| Action payloads carry `context.cloudId`, `context.moduleKey` and product context such as `context.jira.issueKey`; `actionKey` is not documented | Forge `action` module reference |
| `rovo:mcp` endpoint: `https://mcp.atlassian.com/forge/<app-uuid>`, OAuth 2.1 in the browser. Tools are off by default; an org admin turns them on in Administration > Apps > Sites > site > Connected apps > app > Tools | `rovo:mcp` module page and tutorial |
| MCP needs Rovo active on the site, and MCP calls use Rovo credits. Rovo is listed for Standard, Premium and Enterprise plans | Atlassian support docs |
| `app.rovo`: `tag` up to 8 characters, `description` up to 100, `keywords` up to 50 characters in total | Manifest reference |
| Teamwork Graph calls run as the user only (`requestTeamworkGraph` in `@forge/bridge` 7.5, `api.asUser()` in the backend). Curated queries return at most 25 rows a page. | Teamwork Graph docs |
| Curated people and team queries: `atlassianUserInTeams`, `atlassianTeamMembers`, `atlassianTeamsBySpace`, `spacesByAtlassianTeam`. No curated query covers collaboration. | Curated-queries reference |
| Persisted Cypher queries are allowed for new apps. They are registered per app (Query Builder, logged-in browser) and run through `customQuery`. New ones return `QUERY_NOT_FOUND` for about a minute. | Persisted-queries docs |
| Relationships useful for a talk map: `atlassian_user_created_jira_work_item_comment`, `atlassian_user_mentioned_in_jira_work_item_comment`, `atlassian_user_contributed_to_jira_work_item`. Names are taken from the docs' URLs; still to verify in the Query Builder. | Relationship-types reference |
| Installing an app with Teamwork Graph scopes needs an org admin; Atlassian says to install such apps on test organisations only | Teamwork Graph docs |

## Day-1 checks (S1–S7)

| Check | Result | Decision |
| --- | --- | --- |
| S1 seeded data: GOOD, PARTIAL or EMPTY | pending | |
| S2 `requestJira` and `requestTeamworkGraph` from Custom UI; time to collect in the browser | pending | Design gate |
| S3 curated team queries; S3b persisted talk-map query | pending | Teamwork Graph depth |
| S4 trigger and action payloads | pending | WP4, WP5 |
| S5 Broker in Rovo Chat, response time | pending | Agents bonus |
| S6 `who-to-talk-to` over MCP from Claude Code | pending | MCP bonus |
| S7 free judge site without Rovo | pending | Judge instructions |
