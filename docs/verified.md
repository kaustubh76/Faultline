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
| Dependencies, 16 Dec: `@forge/api` 8.6.1, `@forge/bridge` 7.5.1, `@forge/kvs` 2.1.5, `@forge/react` 12.6.2, plus `npm audit fix` (no `--force`). Production advisories went from 15 to 8. All 8 are inside Atlassian's own editor packages (`prosemirror-view`, `@atlaskit/adf-schema` and what depends on them, pulled in by `@forge/react` and `@forge/bridge`); Faultline renders no rich-text editor, and npm's only fix is a downgrade to older major versions. The Forge CLI stays pinned at 16.1.0. | `npm audit --omit=dev`; 141 unit tests, every UI check and `forge lint` pass; deployed as development 3.8.0 |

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
| S4 trigger and action payloads | Trigger (13 Dec): flat payload `id, sourceIssueId, destinationIssueId, sourceProjectId, destinationProjectId, issueLinkType, atlassianId, eventType, selfGenerated, permissions, timestamp, context{cloudId, moduleKey, userAccess}`; no `issueLink` wrapper. Action payload (16 Dec, from the MCP calls): the tool's inputs at the top level (for example `projectKey`, `sprint`, `issueKey`) plus `context {cloudId, moduleKey, userAccess}`. No `accountId` and no `jira` context, so MCP answers are computed live and never kept per viewer. Server time per call 0.3–2.9 s. The probes that logged these shapes were removed on 16 Dec (development 3.8.0); since then each call logs one `FAULTLINE_ACTION {action, ms, outcome, jiraContext}` line, each new link one `FAULTLINE_LINK {commented, reason, risk}` line, and each hourly run one `FAULTLINE_BRIDGES` line of counts. | WP4 reads the flat fields and finds the link in either direction; `selfGenerated` guard plus `filter.ignoreSelf` |
| S5 Broker in Rovo Chat, response time | Rovo is **enabled** on the site (`rovo.isEnabled()` true from the page, 14 Dec). Broker call: pending | Agents bonus |
| S6 `who-to-talk-to` over MCP from Claude Code | **Passed 16 Dec 05:00Z, with 2 bugs found.** Development 3.6.0, on the user's sign-in. The tools are `find-fault-lines_development`, `check-coordination_development` and `who-to-talk-to_development`. **12 calls, 1.2–8.0 s each** (space 8.0 s, sprint current 4.6, next 2.7, backlog 5.0, epic MOBL-2 3.7, mine 3.0, sample 1.8, check-coordination MOBL-8 4.2, who-to-talk-to MOBL-43 3.2). **The 9 reads are identical** to the same reads run locally through `src/service.js` as the same user, apart from `computedAt`: space 8 fault lines; current sprint 7, with MOBL-4 → MOBL-8 landing after Sprint 24 ends; next 0; backlog 3; epic 3, ending 2027-01-15; mine 4. They also match Jira through the Atlassian connector: MOBL-8's two Blocks links, with 8 Deployments links ignored, and MOBL-43 blocked by MOBL-40 and blocking MOBL-47, both owned by Mitch Davis. Sample answers are labelled. `sprint: "yesterday"` is refused in one sentence. **Skill flow:** `claude -p "implement MOBL-43"` in plan mode, with the skill in `~/.claude/skills/`, used the skill, then called `who-to-talk-to` first. It named Mitch Davis, the risk, the 22 Dec sprint end and the contract to confirm, then asked before planning. **Bugs:** an unknown work item (MOBL-999) answers "has no dependencies", and an unknown space (NOPE) answers congruence 100%. Jira's `/search/jql` now returns 200 with no issues for keys that don't exist, instead of 400. Handed to the actions' owner, 16 Dec. **Fixed in `4523b4b` (development 3.7.0)** and rechecked over MCP at 05:13Z. MOBL-999 now gets "MOBL-999 doesn't exist, or you can't see it." NOPE gets "There's no space NOPE, or you can't see it." A missing epic is refused the same way. The verdict names each person once ("Mitch Davis (MOBL-40, MOBL-47)"). A view with no dependencies reports congruence "n/a". The public site follows: a missing item gets a 404 refusal, the Broker hears the refusal, and a listed space that doesn't exist is skipped. | MCP bonus: works from Claude Code. |
| S7 free judge site without Rovo | pending | Judge instructions |
| S8 the site's link types, sprints, releases and teams (Phase 5b) | 15 Dec 05:11Z, as the app, once, counts only (development 3.1.0). **Link types:** 16 on the site; 1 is a dependency (Blocks), 1 relates, 14 are ignored (Cloners, Duplicate, Problem/Incident, Post-Incident Reviews, Polaris and Discovery links, escalations, Deployments, Action item, Resolve). **Links:** on the 31 linked open work items in the software spaces, 19 link ends are dependencies and **58 are ignored kinds**, which the old code scored as "relates"; none is reversed by its wording. **Deadlines:** 15 of 31 items have a due date, 21 an open sprint, 5 an unreleased version. The deadline now comes from the due date for 14 items, a sprint for 15, and nothing for 2, so **14 of the 16 items without a due date now have a deadline**. 2 of the 7 dependencies read gain one where neither side had a due date. **Teams:** the Team field exists but no item has a value. **Cost:** the two settings reads (`/issueLinkType`, `/field` with 340 fields) take 241 ms per request. | Keep the reads per request (no cache). The space query asks only for `issueLinkType in ("is blocked by", "blocks", "relates to")`. Team-field teams stay, for sites that use them. |

## The public site and the MOBL demo space (15 Dec 2026)

| Fact | How we know |
| --- | --- |
| The public site (https://faultline-demo-gamma.vercel.app) reads the demo site's Jira live through an API token: its MOBL-12 data matched a direct Jira read field for field. No sample code is in its bundle. `/api/space` takes 1.8–2.2 s uncached and 0.2 s from Vercel's cache. | Production, 15 Dec |
| Owner searches run four at a time (`f825046`). From the Mac, MOBL's view went from 12.5 s to 9.2 s, and the default view from 16.5 s to 9.7 s. | Timed before and after, 15 Dec |
| Opening a bridge from the public site works end to end. A wrong passcode got 401 and posted 0 comments. The right one posted one comment on each side (MOBL-12, MC-42) as the token's owner. A repeat returned `already: true`, and both views showed the bridge open. The first run's comment on the blocker read backwards, so the comment now names who depends on the work (`8704d95`, development 3.3.0). | Live bridge, 15 Dec |
| MOBL's "Baltimore" board (board 4) matched no work item: its filter is Team (Jira Align) = Baltimore. The sprints were dated 2023–2024, no item had a Team, and the due dates were 2023 ones. `seed/mobl-refresh.mjs` fixed the work items, with a backup and a read-back of every write. The sprints and the release were changed through the Atlassian MCP connector. A re-run plans 0 changes. | Applied 15 Dec; backups in `seed/backups/` (gitignored) |
| After the refresh, board 4 has active Baltimore Sprint 24 (9–22 Dec, 17 items, 5 in progress, 0 overdue, 2 assigned to the token's owner) and Baltimore Sprint 25 (23 Dec – 5 Jan). MOBL Sprints 1 and 2 run on the same dates. Version 1.0 runs 1 Dec 2026 – 15 Jan 2027. Teams: Vault (Baltimore), Orbit and Nova (Cowboys). | `getJiraBoardSprintData` board 4, 15 Dec |
| Due date and Start date were on no MOBL edit screen, so the API refused them (`editmeta`). Both were added to "MOBL: Scrum Default Issue Screen" (10092) and "MOBL: Scrum Bug Screen" (10093). TD shares these screens and has no work items. Undo is `DELETE /rest/api/3/screens/{10092,10093}/tabs/{10095,10096}/fields/{duedate,customfield_10015}`. The 7 epics then got start and due dates around today (MOBL-2: 2026-12-01 → 2027-01-15), and 10 stories' 2023 due dates moved to their sprint's end. | API, 15 Dec 17:04Z |
| The sprint, backlog and epic views on the refreshed MOBL, from the Mac: space 8 fault lines in 10.1 s; `sprint: current` 7 in 8.6 s, with 1 late blocker (epic MOBL-4, due 2027-01-08, blocks MOBL-8 in the sprint ending 2026-12-22); `next` 0 in 6.1 s; `backlog` 3 in 7.5 s; `epic: MOBL-2` 3 in 8.1 s, all before the epic ends (2027-01-15, 31 days left); my work in the current sprint 4 in 6.8 s. No 2023 or 2024 date is left in any answer. | `spaceView`, `epicView`, `myView`, 15 Dec |
| The public Broker uses the views. "Which dependencies could derail the current sprint in MOBL?" got "Baltimore Sprint 24 ends on December 22 (7 days left)", with MOBL-4 → MOBL-8 as landing too late. "Is anything overdue that blocks the epic MOBL-2?" got "Nothing is currently overdue … due in 31 days (Jan 15)", plus the three gaps by name. Each took 8–11 s. | Production chat, 15 Dec |

## Faultline's MCP sign-in from Claude Code (16 Dec 2026)

| Fact | How we know |
| --- | --- |
| Sign in with `claude mcp login faultline`, run in the folder where the server was added: it's local scope. Until then, `claude mcp list` shows `faultline: … ! Needs authentication`, and the connection log says "No access token in storage". The `claude.ai Atlassian ✔ Connected` line is Atlassian's own MCP server, which doesn't carry Faultline's tools. | Live, 15–16 Dec; `~/Library/Caches/claude-cli-nodejs/<project>/mcp-logs-faultline/` |
| Atlassian's consent screen ("Claude Code is requesting access to Faultline") shows an **empty, greyed-out Site picker**, and Accept stays disabled, until an org admin turns on the app's tools: Administration › Apps › Sites › site › Connected apps › Faultline › Details › Tools › **Enable tools**. After that, the site appears and Accept works. A **development** install can expose its tools; no production install is needed. | Live, 16 Dec 04:20–04:57Z; matches a developer community report for a production install |
| The Rovo MCP server's domain settings allow `http://localhost:*/**` and `http://127.0.0.1:*/**` by default. Claude Code's OAuth callback is `http://localhost:<port>/callback`, so keep them. | Atlassian support, "Available Atlassian MCP server domains" |
| Jira's `/rest/api/3/search/jql` returns 200 with 0 issues for `key = MOBL-999` or `project = NOPE`, a key that doesn't exist, rather than 400. `GET /issue/MOBL-999` and `GET /project/NOPE` return 404. | API, 16 Dec |

## The Broker's loop, live on production (22 Dec 2026)

Production Forge 7949f04 on one-atlas-dzhu. The other session drove Rovo Chat in Chrome; the counts come from `forge logs` and the developer console. Timestamps are IST.

| Fact | How we know |
| --- | --- |
| **Bridge from Rovo Chat, with a brief.** At 15:51 the Broker showed Rovo's "Please review" card with the brief, and opened the bridge on Confirm. Comments 84913 (MOBL-4) and 84914 (MOBL-8) both end "To settle: Agree how the User Interface Revisions in MOBL-4 affect the Password security update in MOBL-8 before the Baltimore Sprint 24 ends on 22 Dec." | Jira comments, 22 Dec |
| **The loop closed by itself.** An owner reply on MOBL-8 mentioning Cassi Owens (84923, 15:51) was picked up by the next hourly run: `FAULTLINE_BRIDGES {"checked":1,"nudged":0,"connected":1,"stale":0}` at 16:12:42. At 16:15, "Did the bridge on MOBL-4 and MOBL-8 work?" got "Yes, the bridge worked … now marked as Connected". | `forge logs -e production`; Rovo Chat |
| **S5, response time.** 7 live Rovo questions, each `FAULTLINE_ACTION` 1.1–3.9 s and ok; every answer was on screen within 16 s. In context, Rovo beside MOBL-12 answered "talk to Cassi Owens regarding MC-42", risk 100. | `forge logs`; stopwatch |
| **Production health.** Over 24 h: 31 invocations, 100% success, 0 errors, P50 401 ms, P95 3,422 ms. | Developer console › Monitoring, 22 Dec |
| **MCP for coding agents.** "Expose tools to MCP-compatible apps" is Enabled for the production install. | Atlassian Administration, 22 Dec |
| **A fresh reply now counts as talking.** One mention seconds old scored coverage 0.99999, so MOBL-4 → MOBL-8 stayed a "fault line" at risk 0 while its bridge read Connected. Fixed in `60f924f`: risk 0 counts as covered. The public site also shows any connected bridge as healed (`f4c67c0`), and it now reads the brief back from the bridge comments. | `/api/space?key=MOBL`, 22 Dec 16:00 |
| **The Broker inside Jira Automation.** The rule "Faultline check before work starts" in MOBL (manual trigger → Use agent: Faultline Broker, write actions off → comment on the work item as Faultline Broker) ran on MOBL-12 at 16:28. Its comment 84932, by "Faultline Broker", says the assignee should talk to Cassi Owens about MC-42 (Marketing Campaign Launch), because work has started and there is no recent contact. Both calls were ok: who-to-talk-to took 3,090 ms and check-coordination 3,113 ms. One flaw: the names came out as profile links with invented account ids. Since `4f3cf85` the prompt asks for plain-text names. | Jira comment; `forge logs -e production`, 10:58Z |
| **Not verified.** Rovo Studio's view of the skills, an MCP sign-in on the production install, and app sharing (Distribution: Not sharing). | Not done as of 22 Dec 17:00 |
