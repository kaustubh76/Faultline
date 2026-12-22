# Faultline

**Catch the cross-team dependency before it slips.** Faultline finds the dependencies in Jira whose owners aren't talking, and its Rovo agent, Faultline Broker, gets them talking.

A Forge app for Jira (eligible for Runs on Atlassian), built for Codegeist 2026: Apps for Software Teams, and Best Rovo Agent.

- **Try it without installing:** https://faultline-demo-gamma.vercel.app runs the real space page on a live demo Jira site, plus a Sample org.
- **Install:** see [For judges](#for-judges-paste-into-the-submission) below.

## The loop

| Step | What happens | Where |
| --- | --- | --- |
| **Find** | Every dependency whose owners haven't exchanged a comment or @mention in 90 days, scored 0–100 with the reason and a bridge person | The Faultline tab in each software space; Faultline Broker in Rovo |
| **Tell** | When a blocked work item moves to In Progress, the Broker comments: who to talk to, why now, and the one line that opens a bridge. If there's nothing to say, it stays quiet | Jira Automation calling the Broker |
| **Bridge** | The Broker drafts what the two owners need to settle and by when. One comment on each work item, posted only after a person confirms | Rovo's review card, then both work items |
| **Follow up** | Every hour it checks its bridges: nudges once after two days, marks **Connected** when the owners talk, **Stale** after a week | Hourly scheduled trigger |
| **Measure** | Congruence per space: how much of the dependency weight is covered by real conversation | The space page, and "did it work?" in Rovo |

It runs as the person asking, so it only sees what they can see. It never ranks people, and its own comments never count as contact.

## How it scores

Ties between two people decay with a 30-day half-life over 90 days of shared comment threads and @mentions. A dependency is covered (c = 1) once the owners' tie reaches 2. Each dependency's weight w multiplies link type × deadline urgency (the earliest of the due date, the sprint's end and the release date) × priority × team boundary.

- risk = min(100, 100 · w · (1 − c) / 2.5)
- congruence = Σ w·c / Σ w

## About

Dependency apps draw *what blocks what*. Faultline lays a second map on top, *who actually talks to whom* (shared Jira comment threads and @mentions, with Atlassian Teams from the Teamwork Graph to tell teams apart), and flags every dependency where the two don't line up. It implements socio-technical congruence (Cataldo, Herbsleb et al.).

## What's in this repo

| Path | What it is |
| --- | --- |
| `src/engine/faultline.js` | Scoring engine: coordination requirements, recency-decayed ties, congruence, two-hop brokers, accountable humans for agent-owned work |
| `src/engine/bridges.js` | Bridge follow-up loop: open, nudge once after 48 h, connected, or stale after 7 days |
| `src/data/collect.js` | Builds the two maps: dependencies in scope, plus each owner's last 90 days of activity (their own work, reports and watched items), within a time and size budget that reports partial data |
| `src/data/jira.js`, `client.js`, `fetch-client.js` | Jira adapter behind an injectable client (Forge in production, fetch in scripts and tests) |
| `src/data/twg.js` | Teamwork Graph curated team queries (asUser, paging, retries, HTTP-200 errors, 5 s timeout), never cached across people |
| `src/service.js`, `src/summary.js` | Where work happens: everything as the viewer (panel live; space page kept 15 minutes per viewer), bridge records |
| `src/triggers/jobs.js` | The hourly job: bridge follow-ups |
| `src/triggers/issuelink.js`, `score-link.js` | New link: score that link, comment only on a cross-team blocks/depends link with risk >= 70 |
| `src/space-page/` + `static/space-page/` | Custom UI space page: two-layer map, fault lines, bridges, Ask the Broker (opens Rovo Chat), sample-org mode |
| `src/frontend/issue-panel.jsx` | UI Kit work item panel with bridge status |
| `src/actions/` | Rovo actions shared by the Broker agent and the MCP tools, one function each; `dataset: "sample"` answers from the sample org |
| `src/window.js` | Sprint, backlog and epic views for `find-fault-lines` (inputs `sprint: current / next / backlog` and `epic: <key>`): the JQL for each view, plus what each answer adds: when each sprint or the epic ends, days left, and which blockers land after that or are already overdue |
| `web/`, `demo/` | The public site: the same engine and actions on live Jira through an API token (Vercel functions), the Broker on Gemini with the same three tools, and opening a bridge behind a passcode |
| `seed/mobl-refresh.mjs` | Makes the demo site's MOBL space current: teams, Baltimore board, sprints, release and dates. Dry run by default; `--apply` saves a backup first; `--restore` undoes it |
| `skills/faultline/SKILL.md` | Open-source skill for Claude Code, Cursor and other agents |
| `scripts/setup.sh`, `scripts/inspect-site.mjs`, `seed/seed.mjs` | Demo-site setup, read-only site check, scenario seeding |
| `test/` | Unit tests (`npm test`) including a mock Jira REST server for end-to-end seed, collect, trigger, service and bridge tests; `test/ui` drives the real space-page bundle and the demo in headless Chrome |

Checks: `npm test`, `npm run test:ui` and `forge lint` before every deploy.

What has been checked on a live site (link types, deadlines, timings, the MCP tools from Claude Code) is recorded with dates in `docs/verified.md`.

## For judges (paste into the submission)

1. Install with the installation link, on Jira, on a **test** site, as an **org admin** (the Teamwork Graph team scopes need one).
2. Open a **software** space and pick the **Faultline** tab in the row of tabs at the top of the space (it may sit under **More**). Choose **Sample org** to see the full experience at once on labelled sample data; **This space** analyses your own linked work items.
3. On a work item with "blocks" links, click the **Faultline** icon button under the work item's title: the panel opens above Activity (you need permission to edit the work item).
4. Rovo (sites with Rovo only): chat with **Faultline Broker**, or press **Ask the Broker** on a fault line. Ask about "the sample org" to use the sample data. Ask "Which dependencies could derail the current sprint?", "What in the backlog depends on another team?" or "Is anything overdue that blocks the epic <key>?" for the sprint, backlog and epic views.
5. MCP (optional): Atlassian Administration > Apps > Sites > your site > Connected apps > Faultline > **Details** tab > **Tools** > **Enable tools**. Then add `https://mcp.atlassian.com/forge/bc746c7d-ea02-4923-90db-b8e49ec83118` to Claude Code, sign in with `claude mcp login faultline`, and copy `skills/faultline`.

## Run it

`forge site provision` gives every developer a demo site (Jira, Confluence, JSM, Rovo, seeded demo data, 90 days). `forge register` needs you to be in a Developer Space (`npm run forge -- developer-spaces create`, or the Developer console). One script does the rest:

```bash
nvm install                 # once: the Node version in .nvmrc (the Forge CLI needs 22.23.4+, 24.22.1+ or 26.12.1+)
./scripts/setup.sh          # deps, test, build, login, site, register, lint, deploy, install
./scripts/setup.sh deploy   # or start at any step; each one is safe to re-run
```

The Forge CLI is a dev dependency of this project (`@forge/cli`, pinned). Run other Forge commands as
`npm run forge -- <command>` (for example `npm run forge -- tunnel`), never as a bare `forge`: on
machines with Foundry installed, `forge` is the Solidity tool.

Then, before seeding anything, see what Faultline finds in the seeded data. Judges' demo sites start from the same seed, so this is what they will see:

```bash
ATLASSIAN_SITE=https://<demo-site>.atlassian.net ATLASSIAN_EMAIL=<you> ATLASSIAN_API_TOKEN=<token> \
  node scripts/inspect-site.mjs            # read-only; prints GOOD / PARTIAL / EMPTY
```

If it prints EMPTY or PARTIAL, seed the Northwind Pay scenario with `node seed/seed.mjs` (instructions at the top of that file; it creates the spaces, work items, links and persona comments).

### The UI, without Jira

```bash
npm run demo          # demo/dist/index.html: the real space page on the sample org, plus a simulated work item and Broker chat
npm run test:ui       # clicks through the space page (real, sample, empty, slow, failing and messy data) and the demo in headless Chrome; screenshots in test/ui/out/
npm run demo:deploy   # builds the demo and deploys it to Vercel production (project faultline-demo)
node test/ui/run.mjs --demo-url https://faultline-demo-gamma.vercel.app   # the demo checks, against the deployed site
```

`test:ui` needs Google Chrome or Chromium installed (set `CHROME=/path/to/chrome` if it isn't found). It uses no npm packages beyond esbuild: it drives Chrome over the DevTools protocol with Node's built-in WebSocket.

The public demo is https://faultline-demo-gamma.vercel.app. It carries `noindex` until the submission. When `.env` has `JIRA_EMAIL`, `JIRA_API_TOKEN` and `JIRA_BASE_URL` (copied to Vercel with `npm run web:env`, which never prints a value), it reads the demo site's spaces (`FAULTLINE_SPACES`) live. "Open a bridge" there needs the site's passcode (`FAULTLINE_WRITE_PASSCODE`). Its Vercel project is not connected to Git on purpose: a push never redeploys it, only `npm run demo:deploy` does (the first time, `vercel link --yes --scope <team> --project faultline-demo --cwd demo/dist`).

Every page shows "Build <hash>" in its footer: a hash of the bundle, so you can tell a fresh deploy from a cached page. When something fails in Jira, `forge logs -e development` has a `FAULTLINE_ERROR` line (a resolver failed) or a `FAULTLINE_CLIENT_ERROR` line (the page itself failed), with ids and emails scrubbed.

### The small real cast (live demo data)

A provisioned demo site's sample comments are written by an app account, so Faultline (which only counts people) finds no conversation in them. `seed/cast.mjs` adds a small real story in three spaces, NW Payments, NW Identity and NW Platform: you plus two persona accounts, five work items, five comments, two links. It produces a real fault line with a bridge person, a covered dependency, and a live "open a bridge, reply, Connected" moment.

1. Create two Atlassian accounts (email aliases work), invite them to the site with Jira access, give them persona display names (Mei Chen, Priya Nair), and create an API token for each and for yourself. Either kind of API token works, plain or "with scopes": a token that gets a 401 at the site is tried through `api.atlassian.com`.
2. `cp seed/cast.example.json seed/cast.json` and fill it in. It is gitignored; the script never prints tokens. `"you"` is optional: left out, it is the `.env` account (`JIRA_EMAIL`, `JIRA_API_TOKEN`), the one the public site reads as.
3. `npm run cast -- check` signs in all three accounts and says what a seed would do, and writes nothing. Then `npm run cast`, which ends with a "Seeded …" line listing the work items it made. It refuses to seed twice; `npm run cast -- reset` deletes everything it made. A `--dry-run` never contacts Jira. If creating a space is refused, create NWPAY, NWIDN and NWPLT by hand; the cast reuses spaces that exist.
4. For the demo: open a bridge on the fault line, then `npm run cast -- reply` (Mei answers you) and answer her, then Refresh.

`test/cast.test.js` runs the same script against the mock Jira and checks the story with the real engine.

### The MOBL demo space (current sprints and dates)

A provisioned site's MOBL ("Mobile Dev") space has sprints and due dates from 2023–2024, and its "MOBL Baltimore" board matches no work item. On it, every deadline is long past and every risk is high. `seed/mobl-refresh.mjs` makes it a current space. It splits the work between three Atlassian teams (Vault on the Baltimore board, Orbit and Nova on Cowboys), puts Baltimore's work into a current sprint, gives the epics start and due dates around today, and moves stale due dates to the end of their sprint. Dates are offsets from today, so a re-run months later is current again.

```bash
node seed/mobl-refresh.mjs                 # dry run: every change, old -> new, plus the sprint and release steps
node seed/mobl-refresh.mjs --apply         # saves seed/backups/mobl-<time>.json, then writes and reads every change back
node seed/mobl-refresh.mjs --restore seed/backups/<file> [--apply]
```

The sprint and release steps (create and start the Baltimore sprints, move the Cowboys sprints, date Version 1.0) are printed for the Atlassian MCP connector (`manageJiraSprint`, `manageJiraProjectVersion`). Jira refuses Due date and Start date unless they are on MOBL's edit screen. The script lists any field it had to skip, so add those fields to the screen and run it again.

### Coding agents (MCP bonus)

1. Atlassian Administration > Apps > Sites > your site > Connected apps > Faultline > **Details** tab: at the bottom, under **Tools**, "Expose tools to MCP-compatible apps" is Disabled by default. Click **Enable tools**. Until then, the sign-in screen's **Site** picker is empty and **Accept** stays disabled.
2. `claude mcp add --transport http faultline https://mcp.atlassian.com/forge/bc746c7d-ea02-4923-90db-b8e49ec83118` (one URL for every site: the UUID is Faultline's app id, after `ari:cloud:ecosystem::app/` in `manifest.yml`). The server is added to the folder you run this in.
3. Sign in from that same folder: `claude mcp login faultline` (or, inside `claude`, `/mcp` → `faultline` → **Authenticate**), and approve in the browser. Then `claude mcp list` must show the line that starts with `faultline:` as `✔ Connected`. Until then it shows "Needs authentication". A `claude.ai Atlassian` line is Atlassian's own MCP server, which doesn't carry Faultline's tools.
4. Copy `skills/faultline/` into `~/.claude/skills/` (or your agent's skills folder). The open-source `SKILL.md` tells the agent to call `who-to-talk-to` before changing code for a work item.

On a development install, the tools carry the environment in their names: `find-fault-lines_development`, `check-coordination_development` and `who-to-talk-to_development`. Claude Code finds them under the server as `mcp__faultline__…`.

## Platform checks

The platform checks (data on the site, browser and backend access, the trigger and action payloads, Rovo, MCP, a site without Rovo) and their results are in `docs/verified.md`.

## Privacy stance

Faultline reports on dependencies, not people. It never ranks individuals, shows only the pair of owners on a dependency (who already work on it together), and reads everything it shows a person as that person (Jira and Teamwork Graph alike), keeping results only for them, so it never shows anyone what they couldn't see in Jira. The one exception is the new-link comment, which the app posts with no names or counts.
