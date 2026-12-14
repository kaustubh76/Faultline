# Faultline

Find the cross-team dependencies where the people involved aren't talking, before the deadline breaks there.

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
| `skills/faultline/SKILL.md` | Open-source skill for Claude Code, Cursor and other agents |
| `scripts/setup.sh`, `scripts/inspect-site.mjs`, `seed/seed.mjs` | Demo-site setup, read-only site check, scenario seeding |
| `test/` | Unit tests (`npm test`) including a mock Jira REST server for end-to-end seed, collect, trigger, service and bridge tests; `test/ui` drives the real space-page bundle and the demo in headless Chrome |

Checks: `npm test`, `npm run test:ui` and `forge lint` before every deploy.

Live (9 Dec): registered, `forge lint` clean apart from the `app.rovo` warning, deployed to development and installed in Jira on the demo site. The Day-1 platform checks are recorded in `docs/verified.md`.

## For judges (paste into the submission)

1. Install with the installation link, on Jira, on a **test** site, as an **org admin** (the Teamwork Graph team scopes need one).
2. Open a **software** space and pick the **Faultline** tab in the row of tabs at the top of the space (it may sit under **More**). Choose **Sample org** to see the full experience at once on labelled sample data; **This space** analyses your own linked work items.
3. On a work item with "blocks" links, click the **Faultline** icon button under the work item's title: the panel opens above Activity (you need permission to edit the work item).
4. Rovo (sites with Rovo only): chat with **Faultline Broker**, or press **Ask the Broker** on a fault line. Ask about "the sample org" to use the sample data.
5. MCP (optional): Atlassian Administration > Apps > Sites > your site > Connected apps > Faultline > turn tools on; then add `https://mcp.atlassian.com/forge/<app-uuid>` to Claude Code and copy `skills/faultline`.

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

The public demo is https://faultline-demo-gamma.vercel.app. It carries `noindex` until the submission. Its Vercel project is not connected to Git on purpose: a push never redeploys it, only `npm run demo:deploy` does (the first time, `vercel link --yes --scope <team> --project faultline-demo --cwd demo/dist`).

Every page shows "Build <hash>" in its footer: a hash of the bundle, so you can tell a fresh deploy from a cached page. When something fails in Jira, `forge logs -e development` has a `FAULTLINE_ERROR` line (a resolver failed) or a `FAULTLINE_CLIENT_ERROR` line (the page itself failed), with ids and emails scrubbed.

### The small real cast (live demo data)

A provisioned demo site's sample comments are written by an app account, so Faultline (which only counts people) finds no conversation in them. `seed/cast.mjs` adds a small real story in three spaces, NW Payments, NW Identity and NW Platform: you plus two persona accounts, five work items, five comments, two links. It produces a real fault line with a bridge person, a covered dependency, and a live "open a bridge, reply, Connected" moment.

1. Create two Atlassian accounts (email aliases work), invite them to the site with Jira access, give them persona display names (Mei Chen, Priya Nair), and create an API token for each and for yourself.
2. `cp seed/cast.example.json seed/cast.json` and fill it in. It is gitignored; the script never prints tokens.
3. `npm run cast -- --dry-run`, then `npm run cast`. It refuses to seed twice; `npm run cast -- reset` deletes everything it made.
4. For the demo: open a bridge on the fault line, then `npm run cast -- reply` (Mei answers you) and answer her, then Refresh.

`test/cast.test.js` runs the same script against the mock Jira and checks the story with the real engine.

### Coding agents (MCP bonus)

1. Atlassian Administration > Apps > Sites > your site > Connected apps > Faultline: turn its tools on (off by default).
2. `claude mcp add --transport http faultline https://mcp.atlassian.com/forge/<app-uuid>` (the UUID after `ari:cloud:ecosystem::app/` in `manifest.yml`).
3. Copy `skills/faultline/` into `~/.claude/skills/` (or your agent's skills folder). The open-source `SKILL.md` tells the agent to call `who-to-talk-to` before changing code for a work item.

## Platform checks

The Day-1 platform checks (data on the site, browser and backend access, the trigger payload, Rovo, MCP, a site without Rovo) and their results are in `docs/verified.md`.

## Privacy stance

Faultline reports on dependencies, not people. It never ranks individuals, shows only the pair of owners on a dependency (who already work on it together), and reads everything it shows a person as that person (Jira and Teamwork Graph alike), keeping results only for them, so it never shows anyone what they couldn't see in Jira. The one exception is the new-link comment, which the app posts with no names or counts.
