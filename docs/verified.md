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

## Live on one-atlas-dzhu (10–14 Dec 2026)

| Fact | How we know |
| --- | --- |
| Functions run and `console` output reaches `forge logs` on `nodejs26.x` (Node v26.14): the hourly job's `FAULTLINE_HOURLY` line every hour since 11 Dec | `forge logs -e development` |
| Jira delivers product events to this install: a Relates link the app made (PLAT-33509 ↔ PLAT-33508, removed 20 s later) fired `avi:jira:created:issuelink` | Self-test, 13 Dec 16:11Z |
| `jira:projectPage` is a **tab in the space's horizontal tab bar** (maybe under More), not a sidebar item; URL `/jira/{projectType}/projects/{key}/apps/{appId}/{envId}`. `jira:issuePanel` is an **icon button** under the work item title; only people who can edit the item see it. | Forge module docs (11 Dec); first live check found neither |
| A web trigger (even a development-only ping) costs the app its Runs on Atlassian eligibility and forces a major version | `forge lint` `MAJOR_VERSION_RULE`, 11 Dec |
| The page opens from the direct link `/jira/software/projects/MOBL/apps/<app>/<env>` (without `/c`); the `/c/projects/` form gives "can't find the page" | Live, 13–14 Dec |
| Error texts from the Teamwork Graph can quote account ids; every log line that can carry one is scrubbed (`src/log.js`) | `FAULTLINE_PROBE` line, 14 Dec |
| The app cannot list a site's UI extensions through the GraphQL gateway (`extensionContexts`): missing scopes | Self-test, 13 Dec |
| `app.rovo` added (tag `fltline`); lint clean | `forge lint`, 14 Dec |

## Day-1 checks (S1–S7)

| Check | Result | Decision |
| --- | --- | --- |
| S1 seeded data: GOOD, PARTIAL or EMPTY | 14 Dec, as the app, per software space with the page's budget: **MOBL GOOD**: 64 dependencies, 58 cross-team, 21 open fault lines, 3 at risk 70+ (MOBL-12 → MC-42 at 100, MOBL-12 → MC-8 at 80 with a bridge person, LEO-10 → MOBL-5 at 80), 6 people, 51 unassigned work items, read in 8.7 s. PLAT, MSD PARTIAL (2–3 dependencies, no open fault line); MP, TD EMPTY. | Phase 4 uses MOBL's real data; no persona accounts unless the story needs one. Unassigned work shows as "Unowned". |
| S2 `requestJira` and `requestTeamworkGraph` from Custom UI; time to collect in the browser | 14 Dec 05:50Z, MOBL page, as the user: `requestJira` works (myself 0.84 s, search 0.64 s, comments 0.48 s). A whole-site collect in the browser (150 seed items, 118 linked, 106 threads) took **34.3 s in 306 requests, all 200**. As the user, S1 is GOOD too: 60 dependencies, 163 cross-space links, congruence 17%, but **0 interactions** (see S1b). | The backend design (WP3, 13 Dec) stands: a space page reads one space within 20 s; the browser path would have needed paging and progress for whole-site reads |
| S3 curated team queries; S3b persisted talk-map query | S3a, 14 Dec: `atlassianTeamsBySpace` 0 rows (no teams linked to spaces); `atlassianUserInTeams` rejects a bare account id ("Invalid ARI"); with the user ARI it returns 20 edges but the teams service answers 403, in the browser and the backend alike. S3b pending (Query Builder). | Spaces stand in for teams on this site; `twg.js` sends the user ARI and stops after the first refusal per request. Scopes trimmed if S3b doesn't happen. |
| S4 trigger and action payloads | Trigger (13 Dec): flat payload `id, sourceIssueId, destinationIssueId, sourceProjectId, destinationProjectId, issueLinkType, atlassianId, eventType, selfGenerated, permissions, timestamp, context{cloudId, moduleKey, userAccess}`; no `issueLink` wrapper. Action payload: pending (Broker not tried yet). | WP4 reads the flat fields and finds the link in either direction; `selfGenerated` guard plus `filter.ignoreSelf` |
| S5 Broker in Rovo Chat, response time | Rovo is **enabled** on the site (`rovo.isEnabled()` true from the page, 14 Dec). Broker call: pending | Agents bonus |
| S6 `who-to-talk-to` over MCP from Claude Code | pending | MCP bonus |
| S7 free judge site without Rovo | pending | Judge instructions |
| S8 the site's link types, sprints, releases and teams (Phase 5b) | 15 Dec 05:11Z, as the app, once, counts only (development 3.1.0). **Link types:** 16 on the site; 1 is a dependency (Blocks), 1 relates, 14 are ignored (Cloners, Duplicate, Problem/Incident, Post-Incident Reviews, Polaris and Discovery links, escalations, Deployments, Action item, Resolve). **Links:** on the 31 linked open work items in the software spaces, 19 link ends are dependencies and **58 are ignored kinds**, which the old code scored as "relates"; none is reversed by its wording. **Deadlines:** 15 of 31 items have a due date, 21 an open sprint, 5 an unreleased version. The deadline now comes from the due date for 14 items, a sprint for 15, and nothing for 2, so **14 of the 16 items without a due date now have a deadline**. 2 of the 7 dependencies read gain one where neither side had a due date. **Teams:** the Team field exists but no item has a value. **Cost:** the two settings reads (`/issueLinkType`, `/field` with 340 fields) take 241 ms per request. | Keep the reads per request (no cache). The space query asks only for `issueLinkType in ("is blocked by", "blocks", "relates to")`. Team-field teams stay, for sites that use them. |
