# Faultline: Devpost submission text (draft)

Written for the Codegeist 2026 judges (category: Apps for Software Teams). Every number below comes
from `docs/verified.md`. Lines marked **PENDING** are filled in once measured: the production
installation link, the Broker's response times in Rovo Chat (S5) and its first bridge, the Broker inside
Jira (B6), the Marketing team link (B3), the judge rehearsal, and the video link.
Nothing is filled in before it has been measured.

---

## Tagline

Find the cross-team dependencies where the people involved aren't talking, before the deadline breaks
there. Built for people, Rovo and coding agents.

## Inspiration

Delivery slips at the seams between teams. Jira already tells you that PAY-142 is blocked by IDN-77.
What it doesn't tell you is that the two people who own those work items have never exchanged a word.

Research has measured this for almost twenty years. Cataldo, Herbsleb and Carley (CSCW 2006; ESEM 2008)
called it **socio-technical congruence**: how well the people who *need* to coordinate, because their
work depends on each other, actually *do* coordinate. In their studies, work went faster where
congruence was high. Dependency tools (Plans, Structure, BigPicture) draw what blocks what. None of
them checks whether the owners talk. Faultline does.

AI coding agents sharpen the problem: they change code faster than people coordinate, and they don't
know who owns the other side of a dependency. So Faultline answers that question for agents too.

## What it does

Faultline lays two maps on top of each other, read live from Jira **as the person asking**:

1. **Who needs to talk:** the dependencies between work items (blocks and depends links; clones,
   duplicates and incident links are ignored), and who owns each side.
2. **Who does talk:** shared Jira comment threads and @mentions in the last 90 days, weighted by
   recency. Faultline's own comments and app accounts never count.

Every dependency whose owners don't talk is a **fault line**, scored 0–100. The score is link type ×
deadline urgency × priority × crossing teams, reduced by how much the owners already talk. The deadline
is the earliest of the due date, the sprint's end and the release date. Then Faultline works the
problem, not just the chart:

- **Explains** each fault line in one sentence, with the evidence, and names a **bridge person**
  who is in touch with both owners.
- **Opens a bridge:** one click comments on both work items and mentions both owners and the bridge
  person.
- **Follows up:** one nudge after 48 hours. **Connected** once the owners really talk (a reply, not
  Faultline's own comment). **Stale** after 7 days.
- **Measures:** a congruence score per space, plus a five-week trend.

Where it shows up:

| Surface | What it does |
| --- | --- |
| **Space page** (a Faultline tab in every software space) | The two-layer team map, the fault lines with "why this risk", bridges, "My work", Copy summary for standup, a Sample org |
| **Work item panel** | This work item's dependencies, their state and bridge status |
| **Faultline Broker** (Rovo agent) | "Which dependencies could derail the current sprint?", "What in the backlog depends on another team?", "Is anything overdue that blocks epic MOBL-2?" |
| **MCP tools** (Claude Code, Cursor) | `who-to-talk-to` before an agent changes code for a work item, plus `check-coordination` and `find-fault-lines`, and `open-bridge` only after the developer says yes. An open-source `SKILL.md` makes the agent ask first. |
| **New-link trigger** | When someone adds a risky cross-team blocks link, one short comment on it. Nothing for low-risk, same-team or relates links. |

**Privacy is a feature.** Faultline reports on dependencies, never ranks people, and shows only the
two owners already on a dependency. Everything is computed as the viewer, and kept only for that
viewer (15 minutes), so nobody can learn anything from Faultline that they couldn't already see in Jira.

## How we built it

- **Forge, Runs on Atlassian eligible:** Custom UI space page, UI Kit issue panel, a Rovo agent with
  three read actions, one write action and three Rovo skills, `rovo:mcp` exposing the same four actions
  as MCP tools, a product trigger, an hourly scheduled trigger, and Forge KVS.
- **Engine:** pure JavaScript with no I/O, so the same code runs in Forge functions, in tests and in the
  public demo. Recency-decayed ties, two-hop bridge people, and an accountable human for work an AI
  agent owns.
- **Reads the site's own configuration:** link types by their wording (so "depends on" reads in the
  right direction, and clone links don't count), the Sprint and Team fields, and unreleased versions.
- **Sprint, backlog and epic views** as one JQL window each, with "lands after the sprint ends" and
  "already overdue" flags.
- **Tested end to end:** 166 tests in 24 suites, including a mock Jira REST server that the real data
  layer, service and bridge code run against, and a headless-Chrome suite that clicks through the real
  page bundle.

## Challenges we ran into

- **Signals that aren't people.** A provisioned demo site's comments are all written by an app
  account. Counting them would have shown everyone "talking". Faultline counts only human authors, and
  its own bridge comments never count as contact.
- **Link types that aren't dependencies.** On the demo site, 58 of 77 link ends on linked open work
  items were clones, incident, discovery or escalation links that a naive reader scores as
  dependencies. Faultline classifies each link type by its wording.
- **Deadlines without due dates.** 16 of 31 linked open items had no due date. Using sprint ends and
  release dates gave 14 of those 16 a real deadline.
- **Jira's quiet answers.** Jira's search now returns "no results" for a work item or space that
  doesn't exist. Read naively, that is "no dependencies" or "congruence 100%". Faultline checks once
  and says "MOBL-999 doesn't exist, or you can't see it." instead.

## Accomplishments that we're proud of

- **Coding agents ask before they build.** In Claude Code, "implement MOBL-43" with the skill
  installed called `who-to-talk-to` first. It named the owner, the risk, the 22 Dec sprint end and the
  contract to confirm, then asked before planning. Across three runs of 12 MCP calls each (16 Dec), every
  call answered in 1–10 s. The 8 data reads matched the same reads run locally as the same user, field for
  field apart from the timestamp.
- **Sprint answers on live data.** "Which dependencies could derail the current sprint in MOBL?"
  answers with the sprint's end date, the days left, and the one blocker that lands after it.

## What we learned

- The hard part isn't the score. It's deciding what counts as two people talking, and being honest when
  the data can't tell.
- Computing as the viewer is the only privacy model that holds. It also made the design simpler: no
  shared cache to protect.

## What's next for Faultline

- More signals behind the same privacy rule, read as the viewer: Confluence page comments, and
  Bitbucket pull request reviews once they're readable through the Teamwork Graph.
- A "before the sprint starts" check in sprint planning.
- Organisation-wide congruence trends for engineering leads.

---

## How to test (start with the Sample org)

**Try it without installing:** https://faultline-demo-gamma.vercel.app runs the real space page on the
live demo Jira site. It has the Sample org, a real work item with its comments, and a Broker (Gemini) that
answers only by calling Faultline's read tools. Opening a real bridge there asks for a passcode.

1. Install from the installation link on a **test** Jira site, as an **org admin**. (The Teamwork
   Graph team scopes need an org admin.) **PENDING:** the production installation link.
2. Open any **software** space and choose the **Faultline** tab in the row of tabs at the top (it may
   be under **More**). Choose **Sample org**: the full experience at once, on labelled fictional data.
   Click a team, open a fault line's details, **Open a bridge**, and watch it turn Connected. **Reset
   the sample** starts it again.
3. **This space** analyses your own linked work items. Faultline reads only what you can see. To try it
   on an empty site: link two work items in different spaces with "blocks", assign them to two people,
   and press **Refresh**.
4. On a work item with a "blocks" link, click the **Faultline** icon under the title. The panel opens
   above Activity.
5. Optional, with Rovo on the site: chat with **Faultline Broker**. Ask "Which dependencies could derail
   the current sprint?", or anything about "the sample org".
6. Optional, MCP (needs Rovo and an admin toggle): Atlassian Administration › Apps › Sites › your site ›
   Connected apps › Faultline › Details › Tools › **Enable tools**. Then
   `claude mcp add --transport http faultline https://mcp.atlassian.com/forge/bc746c7d-ea02-4923-90db-b8e49ec83118`,
   `claude mcp login faultline`, and copy the skill from the space page's **Copy SKILL.md**.

**PENDING (judge rehearsal, Mon 21):** the measured time for steps 1–4 on a fresh site.

## Built for agents: the bonus prizes

Faultline is one engine with three ways for agents to use it. Each bonus below has its own use case,
what is new about it, the proof, and its chapter in the video.

### Best Rovo Agent: Faultline Broker, a coordination agent that acts with consent and then checks back

**The use case.** A delivery lead asks, in Rovo Chat: "Which dependencies could derail the current
sprint in MOBL?"
- The Broker answers from computed data, not from a guess. On 21 Dec, on our demo site: Sprint 24 ends
  22 Dec; MOBL-4 is due 8 Jan and blocks MOBL-8, so it lands after the sprint; the two owners have no
  shared comment thread or mention in Jira in 90 days.
- It offers to act: "Open a bridge on MOBL-4 and MOBL-8?" Only after the person confirms, it comments on
  both work items, mentions both owners and a bridge person, and proposes a 15-minute sync.
- It follows up without being asked. An hourly job checks every open bridge, nudges the bridge person
  once after 48 hours if nobody has talked, and marks it **Connected** when the owners reply (or
  **Stale** after 7 days). Ask "did it work?" and the Broker reports that status.

**What's new.**
- **Grounded, every time.** Four Forge actions, each its own function: `find-fault-lines` (a space,
  your own work, the current or next sprint, the backlog, an epic), `check-coordination` and
  `who-to-talk-to` (one work item), and `open-bridge`. The prompt forbids inventing people, counts or
  risks, and the answers carry their own evidence and deadline source ("Sprint 24 ends 22 Dec").
- **Three Rovo skills** (`rovo:skill`), each with its own instructions and a reference of the answer
  fields built from real answers:
  - `check-dependencies-before-work`: before someone starts or changes a work item, who to talk to,
    the risk, the bridge person and a next step. With a work item open in Jira, no key is needed.
  - `review-sprint-coordination`: a space, sprint, backlog, epic or "my work" review that leads with
    what could derail the sprint or epic.
  - `open-a-bridge`: only after a yes, never on sample data, one bridge per confirmation.

  **PENDING:** the skills seen in Rovo Studio for other agents to reuse.
- **One write, behind consent.** `open-bridge` is the only action that changes Jira, from Rovo or from
  MCP. It runs only after the person confirms, accepts the two keys in either order, and never opens a
  second bridge on the same pair.
- **Agents as owners of work.** When the other side of a dependency is owned by an AI agent, the Broker
  doesn't ask you to talk to a bot. It names the accountable human instead.
- **Planning-aware.** It knows which blockers land after the sprint ends, which are already overdue,
  and what in the backlog isn't ready.
- **It never ranks people.** It only ever names the two owners already on a dependency and a bridge
  person.
- **Follow-up suggestions** after each answer, built from the keys it just found ("Open a bridge on
  MOBL-4 and MOBL-8").

**Proof.** Broker answers on live data in Rovo Chat (17 Dec). **PENDING (S5):** the response times of
three questions, and the first bridge opened from Rovo landing on MOBL-4 and MOBL-8 (21 Dec).
**PENDING (B6):** the Broker working inside Jira itself.

**In the video:** chapter 3:00, "Rovo agent".

### Best MCP App: coding agents ask who to talk to before they write code

**The use case.** A developer types `claude "implement MOBL-43"`.
- Faultline's skill makes Claude Code call `who-to-talk-to` before it plans anything.
- The answer: MOBL-40, owned by Mitch Davis, blocks this work; the risk; the sprint ends on 22 Dec; and
  the contract to confirm with him. Claude asks before writing a line of code.
- When the gap is risky (70 or more), Claude offers to open a bridge, and opens it only after the
  developer says yes: one comment on both work items, both owners tagged.
- **A second use case**, sprint planning from the terminal: "What in MOBL's backlog isn't ready for the
  next sprint?" The tools compare each backlog item's blocker date with the sprint's end date.

**What's new.**
- **A new kind of context for coding agents.** Agents multiply how fast code changes, but they never
  attend a standup. Faultline gives them the one thing the code can't tell them: which humans need to
  talk first.
- **Tools designed for agents, not screens.** Four tools served by `rovo:mcp`, the same Forge actions
  as the Broker, so both always agree. Three read, and `open-bridge` writes:
  - narrow inputs;
  - structured output: `coordination` (direct, via-broker, gap, agent-owned, unowned, same-person),
    `risk` 0–100, `deadline` with its source, `workStarted`, `accountable` for agent-owned work, and a
    one-line `verdict`;
  - refusals as errors ("MOBL-999 doesn't exist, or you can't see it."), never an empty answer that
    reads as "no dependencies".
- **Writes only on a yes.** The three reads are free to call. `open-bridge` is offered by the skill
  only after a gap at risk 70 or more, and called only after the developer agrees. The agent never
  posts to Jira on its own. **PENDING:** `open-bridge` over MCP seen on production.
- **Safe by construction.** OAuth 2.1 as the developer, computed live as that person, nothing stored for
  MCP calls, and no servers outside Atlassian (Runs on Atlassian eligible).
- **An open-source skill** (`skills/faultline/SKILL.md`) that turns the tools into a habit: before
  implementing or pulling a work item, check who to talk to.

**Proof.** Three runs of 12 calls from Claude Code (16 Dec), every call answered in 1–10 s. The 8 data
reads matched the same reads run locally as the same user, field for field apart from the timestamp.
With the skill installed, "implement MOBL-43" called `who-to-talk-to` first, named the owner, the risk,
the 22 Dec sprint end and the contract to confirm, then asked before planning.

**In the video:** chapter 2:20 (implement MOBL-43) and chapter 3:40 "MCP" (the backlog check).

### Best Teamwork Graph Integration: team structure from the graph, read as you

**The use case.** MOBL-12, owned by Team Vault, waits on MC-42 in the Marketing Content space.
**PENDING (B3):** with the Marketing team linked to that space, Faultline reads "Marketing" from the
Teamwork Graph, so the dependency is correctly cross-team ("Crosses Team Vault and Marketing"), and
the answer says where each team came from.

**What's new.**
- **Teams change the analysis, not just the labels.** A dependency that crosses teams weighs twice as
  much in its risk score as one inside a team. A space linked to an Atlassian Team takes that team, so two spaces run by one team are not a
  cross-team dependency. A work item's Jira Team field takes precedence. Where neither is set, the space
  stands in. Every answer says which source it used.
- **People's teams, from the graph.** Each owner's Atlassian Teams come from `atlassianUserInTeams`.
  For teams linked to a space, they decide who can bridge inside the team when a work item has no owner,
  and which human answers for work an AI agent owns.
- **As the person asking, always.** Curated queries `atlassianTeamsBySpace` and `atlassianUserInTeams`
  run through `requestTeamworkGraph` as the user, never as the app. Nothing is cached across people.
- **Hardened against the failures we met live:**
  - errors that arrive with HTTP 200;
  - rows silently missing when a scope is absent;
  - 25-row pages that keep going;
  - rate limits (with backoff);
  - a 5-second timeout per lookup;
  - an error about one record (16 Dec), which skips that person only.

  A refusal for the whole site is asked once per request, falls back, and says so in one sentence.

**Proof.** On our demo site, people's Atlassian Teams have loaded without an error since 16 Dec.
**PENDING (B3):** the Marketing team named on the map and in the Broker's answer.

**What's next.** The graph also knows who reviewed whose pull requests and who co-wrote which
Confluence pages. Read as the viewer, those become new "who does talk" signals beside Jira comments. The
queries are designed (`docs/twg-talk-map.md`); our demo site's graph holds no such activity for its
demo owners yet (checked 21 Dec), so we didn't ship a signal we couldn't show.

**In the video:** chapter 4:15, "Teamwork Graph".

---

## Form fields

- **Category:** Apps for Software Teams.
- **Bonus prizes:** Best Rovo Agent, Best MCP App, Best Teamwork Graph Integration (the names on the
  form may differ; tick all three).
- **Built with:** forge, jira, rovo, atlassian-mcp, teamwork-graph, javascript, node.js, custom-ui,
  ui-kit, forge-storage, esbuild. The public demo also uses vercel and gemini.
- **Try it out:** https://faultline-demo-gamma.vercel.app (the repository is private).
- **Video:** **PENDING:** the public YouTube link.

### Technology explanation

Faultline is a Forge app (Runs on Atlassian eligible, `nodejs26.x`) for Jira. A Custom UI space page and
a UI Kit work item panel call a Forge resolver. A Rovo agent, Faultline Broker, has four Forge actions:
three reads, and `open-bridge`, which writes only after the person confirms, and three Rovo skills
(`rovo:skill`) that package them for work items, sprint reviews and bridges. `rovo:mcp` exposes the same
four actions as MCP tools for Claude Code and Cursor; the open-source skill calls `open-bridge` only after
the developer says yes. A product trigger on new issue links and an hourly
scheduled trigger close the loop, and Forge KVS keeps per-viewer results for 15 minutes plus the bridge
records. Every read goes to Jira's REST API as the person asking. Atlassian Teams come from the Teamwork
Graph's curated queries (`atlassianTeamsBySpace`, `atlassianUserInTeams`), also as the user, with paging,
retries, a 5-second timeout and a circuit breaker. A pure JavaScript engine computes socio-technical
congruence: dependencies (who needs to talk) against shared comment threads and @mentions in the last 90
days (who does talk). It scores each gap 0–100 and names a bridge person.
