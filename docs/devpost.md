# Faultline: Devpost submission text (draft)

Written for the Codegeist 2026 judges (category: Apps for Software Teams). Every number below comes
from `docs/verified.md`. Lines marked **PENDING** are filled in once measured: the production
installation link, the Broker's response times in Rovo Chat (S5) and its first bridge, the Broker inside
Jira, the Marketing team link, the judge rehearsal, and the video link.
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
| **Space page** (a Faultline tab in every software space) | A verdict, four tiles and the two-layer team map, then tabs: **Triage** (the fault lines riskiest first, each with a case file: the dependency drawn as a crack between its owners, why this risk, evidence, who can bridge it, and the next best action), **Ship window** (which blockers land after the sprint), **Teams** (the team seams) and **Agents** (what Faultline offers Rovo and coding agents). Also "My work", Copy summary for standup, and a Sample org |
| **Work item panel** | This work item's dependencies, their state and bridge status |
| **Faultline Broker** (Rovo agent) | "Which dependencies could derail the current sprint?", "Which teams need to talk?", "Who do I need to talk to before I start this?" It drafts what the owners need to settle, opens a bridge only after you confirm, and reports whether it worked. |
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
- **Tested end to end:** 198 tests in 29 files, including a mock Jira REST server that the real data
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
   The **Triage** tab opens the case file of the riskiest fault line. Click **Open a bridge via Priya
   Nair** and watch it turn Connected. **Reset the sample**, in the card under the queue, starts it again.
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
   `claude mcp login faultline`, and copy the skill from the Faultline tab's **Agents** tab (**Copy SKILL.md**).

**PENDING (judge rehearsal, Mon 21):** the measured time for steps 1–4 on a fresh site.

## Best Rovo Agent: Faultline Broker

**Rovo agents answer questions. Faultline Broker closes loops.** It finds the dependencies where the
people who must coordinate aren't talking. It briefs the conversation they need, opens it only with your
consent, follows up until the owners connect, and shows the result. It is built on a measured idea,
socio-technical congruence (Cataldo, Herbsleb and Carley), not on a guess.

### The loop, live on our demo site
1. **Ask.** "Which of my dependencies need a conversation?" The Broker answers from computed data: MOBL-4
   (User Interface Revisions) blocks MOBL-8 (Password security update); Sprint 24 ends 22 Dec, but MOBL-4
   is due 8 Jan; the two owners have no shared comment thread or mention in Jira in 90 days.
2. **Brief.** It drafts what the owners need to settle, and by when, from the titles and the deadline,
   and asks: "I'll comment on MOBL-4 and MOBL-8, mention both owners, and propose a 15-minute sync to
   settle: … Go ahead?" Rovo's confirmation shows the brief before anything is posted.
3. **Act, once.** On a yes, one comment on each work item: both owners mentioned (and the bridge person,
   when there is one), the deadline and where it comes from, and **To settle: …**.
4. **Follow up.** Every hour Faultline checks the open bridges. When one owner replies to the other, the
   bridge turns **Connected**. Two days without contact brings one nudge to the bridge person, repeating
   the brief; a week without contact turns it **Stale**.
5. **Report.** "Did it work?" gets the status, when it opened, and what was to be settled.

**Seen on production, 22 Dec (IST):**
- **15:51:** the bridge was opened from Rovo Chat. Rovo's "Please review" card showed the brief: *Agree how
  the User Interface Revisions in MOBL-4 affect the Password security update in MOBL-8 before the
  Baltimore Sprint 24 ends on 22 Dec.* A comment ending **To settle: …** landed on each item.
- **15:51:** the owner of MOBL-8 replied, mentioning the owner of MOBL-4.
- **16:12:** the hourly check logged `{"checked":1,"connected":1}`.
- **16:15:** "Did the bridge on MOBL-4 and MOBL-8 work?" → *"Yes, the bridge worked … now marked as
  Connected. It was opened earlier today (at 10:21 UTC) to settle how the UI revisions affect the
  password update before the Baltimore Sprint 24 ends."*

### What's new
- **Grounded, every time.** Four Forge actions, each its own function: `find-fault-lines` (a space, your
  own work, the current or next sprint, the backlog, an epic), `check-coordination`, `who-to-talk-to`
  and `open-bridge`. Every answer names work items by title, says where its deadline comes from ("Sprint
  24 ends 22 Dec") and gives its evidence. The prompt forbids inventing people, counts or risks.
- **The agent writes the brief; the action keeps it safe.** The Broker drafts one sentence on what to
  settle. The person sees it in Rovo's confirmation. The action posts it as plain text, at most 200
  characters, so it can't mention or link anyone.
- **It remembers and checks back.** Each bridge is a record, not a chat message: followed up hourly,
  nudged once, closed as Connected or Stale. That's an agent that keeps going after the conversation
  ends.
- **It knows when the owner is an agent.** When an AI agent owns the other side of a dependency, the
  Broker doesn't ask you to talk to a bot: it names the accountable human.
- **It sees the organisation, not just the ticket.** "Which teams need to talk?" answers with the team
  pairs that depend on each other most and talk least: Conway's law, measured.
- **It works where teams already are:**
  - Rovo Chat;
  - beside the work item you're looking at, with no key to type;
  - Jira Automation, as a pipeline around the moments that matter. Every rule hands the Broker a read-only question, and every comment is authored by Faultline Broker:
    - **work starts:** "Faultline: talk before you start" fires when a blocked work item moves to In Progress. That's when the risk jumps, because the blocked work has begun. It tells the assignee who to talk to and why now, and ends with the exact request that opens a bridge. Work with no blocker, or no gap, gets nothing;
    - **on demand:** "Faultline check before work starts" (a manual rule);
    - **sprint start:** "Faultline sprint briefing" emails the person who starts a sprint the riskiest dependencies and the team seams. It is set up and fires when the next sprint starts; it hasn't fired yet;
    - **already built in:** a risky new cross-team link is flagged as it's created (a Forge trigger), and every hour the open bridges are followed up.
  - three reusable Rovo skills (`check-dependencies-before-work`, `review-sprint-coordination`,
    `open-a-bridge`; **PENDING, B5:** seen in Rovo Studio);
  - the same four actions as MCP tools, so a coding agent asks who to talk to before it writes code.

### Trust, by construction
- It runs as the person asking, so it only sees what they can see in Jira.
- It never ranks people. It names only the two owners already on a dependency and a bridge person.
- Its one write needs a yes, and a pair never gets a second bridge.
- Faultline's own comments never count as contact.
- Runs on Atlassian eligible: no servers outside Atlassian, and logs carry no names, ids or comment text.

### Proof
| What | Seen | Where |
| --- | --- | --- |
| Broker answers on live data in Rovo Chat | 17 Dec | Rovo Chat on our demo site |
| Seven live questions, each answered within 16 s; the Forge action itself took 1.1–3.9 s (`FAULTLINE_ACTION`, all `ok`) | 22 Dec | Rovo Chat, the production log |
| "Which teams need to talk in MOBL?" → Team Orbit ↔ Marketing (3 dependencies, 29% covered), Team Vault ↔ Team Orbit (3, 33%) | 22 Dec | Rovo Chat |
| A bridge opened from Rovo, with "To settle", on MOBL-4 and MOBL-8 | 22 Dec, 15:51 IST | the two Jira work items |
| The bridge turns Connected after an owner's reply | 22 Dec, 16:12 IST | the production log, then "did it work?" |
| The Broker beside a work item, with no key: "talk to Cassi Owens regarding MC-42", risk 100 | 22 Dec | Rovo beside MOBL-12 |
| The Broker inside Jira Automation: run on MOBL-12, it called who-to-talk-to and check-coordination (3.1 s each) and commented "the assignee should talk to Cassi Owens regarding MC-42 (Marketing Campaign Launch)" | 22 Dec, 16:28 IST | MOBL-12, the production log |
| The pipeline fires by itself: MOBL-22, which has no blocker, moved to In Progress and got nothing. MOBL-43 moved to In Progress, and the Broker commented that Kaushtubh Agrawal should talk to Mitch Davis about MOBL-40 and MOBL-47 (risk 60): "MOBL-43 has already started while MOBL-40 is still open and due by the end of Baltimore Sprint 24 today". It ended with "Open a bridge on MOBL-40 and MOBL-43" and "Open a bridge on MOBL-43 and MOBL-47". Rovo's run details put it at 10 Rovo credits | 22 Dec, 16:48 and 17:41 IST | MOBL-43, MOBL-22, the rule's audit log, the production log |
| Recorded for the video: MOBL-47 moved to In Progress, and within the minute the Broker commented that Kaushtubh Agrawal should talk to Mitch Davis, "as MOBL-43 blocks MOBL-47" (risk 60), ending with "Open a bridge on MOBL-43 and MOBL-47". Asked to open it, the Broker drafted what to settle; the first draft named the dependency the wrong way round, was corrected in the chat, and only then confirmed. Both work items got the comment with "To settle" | 22 Dec, 22:03–22:06 IST | MOBL-47, MOBL-43, Rovo Chat |
| The live sprint question on the day of the video: 25% congruence, 6 open fault lines, MOBL-12 → MC-42 at risk 100 | 22 Dec, 22:00 IST | Rovo Chat |
| Production, last 24 hours: 31 invocations, 100% success, 0 errors, P50 401 ms, P95 3.4 s, each action charted separately | 22 Dec | the developer console's Monitor |
| The same actions over MCP: three runs of 12 calls, 1–10 s each; "implement MOBL-43" asked first | 16 Dec | Claude Code |
| 198 tests in 29 files, including the brief end to end on a mock Jira REST server | 22 Dec | `npm test` |

**In the video (2:59, a live screen recording):** 0:23 the Faultline tab on live data; 0:57 the
Broker in Rovo on the live sprint; 1:29 the work-start comment on MOBL-47 (Jira Automation); 1:55 the bridge,
drafted, corrected and confirmed; 2:15 "did it work?" → Connected; 2:28 the deployed demo site.

### Also in Faultline (not entered for another bonus)
- **MCP for coding agents.** The Broker's four actions are also MCP tools (`rovo:mcp`). With the
  open-source skill, `claude "implement MOBL-43"` calls `who-to-talk-to` before planning, names the owner
  of the blocking work, the risk and the sprint end, and asks first. It opens a bridge only after the
  developer says yes.
- **Team structure from the Teamwork Graph.** Atlassian Teams come from the graph's curated queries
  (`atlassianTeamsBySpace`, `atlassianUserInTeams`), as the person asking. Every answer says where a
  team came from, and the map marks teams from the graph.

---

## Form fields

- **Category:** Apps for Software Teams.
- **Bonus prize:** Best Rovo Agent (one bonus per entry).
- **Built with:** forge, jira, rovo, atlassian-mcp, teamwork-graph, javascript, node.js, custom-ui,
  ui-kit, forge-storage, esbuild. The public demo also uses vercel and gemini.
- **Try it out:** https://faultline-demo-gamma.vercel.app (the repository is private).
- **Video:** **PENDING:** the public YouTube link.

### Technology explanation

Faultline is a Forge app (Runs on Atlassian eligible, `nodejs26.x`) for Jira. A Custom UI space page and
a UI Kit work item panel call a Forge resolver. A Rovo agent, Faultline Broker, has four Forge actions:
three reads, and `open-bridge`, which writes only after the person confirms and posts a brief the agent
drafted ("To settle"), and three Rovo skills
(`rovo:skill`) that package them for work items, sprint reviews and bridges. `rovo:mcp` exposes the same
four actions as MCP tools for Claude Code and Cursor; the open-source skill calls `open-bridge` only after
the developer says yes. A product trigger on new issue links and an hourly
scheduled trigger close the loop, and Forge KVS keeps per-viewer results for 15 minutes plus the bridge
records. Every read goes to Jira's REST API as the person asking. Atlassian Teams come from the Teamwork
Graph's curated queries (`atlassianTeamsBySpace`, `atlassianUserInTeams`), also as the user, with paging,
retries, a 5-second timeout and a circuit breaker. A pure JavaScript engine computes socio-technical
congruence: dependencies (who needs to talk) against shared comment threads and @mentions in the last 90
days (who does talk). It scores each gap 0–100 and names a bridge person.
