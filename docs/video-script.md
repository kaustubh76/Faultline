# Faultline: demo video script

For you to record on one-atlas-dzhu, which runs the **production** build since 21 Dec (the build judges
install). The core story runs 3:00; the bonus chapters follow, each with its own title card, and the
whole video ends by 4:50, inside the 5:00 limit.

What is on screen:
- **0:00–1:50, the Sample org** inside Jira's Faultline tab. It is labelled on the page itself; add a
  "sample data" caption for the whole segment. (The real cast didn't run by the Fri 18 cutoff, so the
  sample carries the headline story.)
- **1:50–3:00, live data:** the Broker on MOBL's current sprint, then Claude Code on MOBL-43.
- **3:00–4:50, the Broker chapter (Best Rovo Agent):** live, from the live-loop recording (see "Before you record", step 4).
- **Last-resort fallback:** the public demo (https://faultline-demo-gamma.vercel.app), only for a cutaway
  if a live shot fails. Label it "public demo site" on screen.

**Record by Tue 22 Dec.** MOBL's current sprint (Baltimore Sprint 24) ends on 22 Dec; after that the
current sprint is Sprint 25 and the 1:50 answer changes.

## Before you record (10 minutes)

1. **The Faultline tab, Sample org, reset.** In MOBL, open the **Faultline** tab and choose **Sample org**.
   On the **Triage** tab, press **Reset the sample** in the **Link two work items** card under the queue,
   so the headline has no bridge yet. Do this before every take.
2. **Two browser windows,** both signed in as you, each at 1280 px wide:
   - the MOBL space's **Faultline** tab;
   - a new Rovo Chat with **Faultline Broker** chosen by name.
3. **A terminal in a folder where Faultline's MCP server is signed in,** with the skill in
   `~/.claude/skills/faultline/`. After the switch to production, an org admin turns the tools on again
   for the new install (Administration › Apps › Sites › one-atlas-dzhu › Connected apps › Faultline ›
   Tools › **Enable tools**), and you run `claude mcp login faultline` again. `claude mcp list` should
   show `faultline: ✔ Connected`, and the tools no longer carry a `_development` suffix.
4. **The live-loop recording** (the Broker chapter): the bridge on MOBL-4 → MOBL-8 with its brief,
   your reply to Cassi Owens, and "did it work?" → Connected. The bridge check runs at 12 past each hour
   (IST), so open the bridge and post the reply before a :12, and ask "did it work?" after it. If you need
   a fresh bridge, use MOBL-43 → MOBL-47, never MOBL-12 → MC-42 (comments from 15 Dec).
5. **Do not disturb on,** browser zoom at 100%, bookmarks bar hidden.

## The story (3:00)

The banner reads "Sample org (Northwind Pay): demo data computed in your browser with the real Faultline
engine, not your Jira", and the status line "Sample data: Northwind Pay, 5 teams, 13 people, 2 agents. Not
your Jira." Keep both in frame until 1:50. The numbers below were checked on 21 Dec with the engine the
page runs; the sample's dates are fixed, and its "today" is 7 Dec 2026.

| Time | On screen | Voice-over (say it in your own words) |
| --- | --- | --- |
| 0:00 | The Faultline tab on **Sample org**, banner visible: the verdict, the four tiles and the map. The **Triage** tab's case file is already open on the headline fault line: IDN-77 blocks PAY-142 | "This is Northwind Pay, a sample org. Arjun's payments work, PAY-142, is blocked by Mei's identity change, IDN-77. Jira knows about the link. What it doesn't know is that Arjun and Mei have never said a word to each other. That's where deadlines break." |
| 0:15 | Under the map, click **What blocks what**, then **Who talks to whom**, then back to **Both layers** | "Faultline lays two maps on top of each other: who needs to talk, because their work depends on each other, and who actually talks, in Jira comments and mentions. On your own site, it reads everything as you, so it only uses what you can see." |
| 0:35 | The case file: the blocker and waiting cards with the red crack "no contact in 90 days", Priya Nair as the bridge arc underneath, then **Why risk 93** and its bars | "Risk 93: a blocking link, the Identity 3.2 release nine days out, work on PAY-142 already started, high priority, two teams, and no contact in 90 days. And here's the bridge person, Priya, who has worked with both sides." |
| 1:05 | In **Next best action**, click **Open a bridge via Priya Nair**. The comment appears in the case file's thread: a 15-minute sync for Mei, Arjun and Priya | "One click: Faultline writes this comment on both work items, tags the two owners and Priya, and proposes a 15-minute sync. In the sample it stays on this page; on your own site it's a real Jira comment." |
| 1:25 | About 2 seconds later, Mei's reply appears ("happy to sync"). The crack becomes a solid green line and the Congruence tile goes from 58% to 74% | "In the sample, the reply is simulated so you can see the whole loop. On a real site, Faultline waits for a real reply, checks every hour, and nudges once after two days if nobody has talked. Faultline's own comments never count as contact." |
| 1:50 | Rovo Chat → Faultline Broker: "Which dependencies could derail the current sprint in MOBL?" | "The same engine is a Rovo agent, on live data. Ask it about your sprint, and it tells you which blockers land after the sprint ends, and who to talk to." (On 21 Dec: Baltimore Sprint 24 ends 22 Dec, and MOBL-4, due 8 Jan, blocks MOBL-8.) |
| 2:20 | Terminal: `claude "implement MOBL-43"`. Claude Code calls `who-to-talk-to` and stops before planning | "And coding agents. Through MCP, Claude Code asks Faultline before it touches a work item. It finds the dependency, names the owner and the risk, and asks you first. Agents change code fast; this keeps them from outrunning the conversation." |
| 2:45 | The page footer ("Faultline shows you only what you can see in Jira. It reports on dependencies and never ranks people."), then a title card with Cataldo, Herbsleb & Carley, CSCW 2006 / ESEM 2008 | "It never ranks people: it shows only the two owners already on a dependency. It's socio-technical congruence, a measure researchers have tied to faster delivery for nearly twenty years, finally inside Jira. Faultline." |

Live numbers come from the screen on the day; don't say one before you've seen it.

## The Broker chapter (3:00–4:50): Best Rovo Agent

Open with a 2-second title card, "Faultline Broker: a Rovo agent that closes loops". Most of this
chapter comes from the live-loop recording (see "Before you record", step 4). YouTube chapters: `docs/youtube-description.md`.

| Time | On screen | Voice-over (in your own words) |
| --- | --- | --- |
| 3:00 | **Brief and bridge.** Rovo Chat, Faultline Broker: "Which of my dependencies need a conversation?" The answer names MOBL-4 (User Interface Revisions) blocking MOBL-8 (Password security update), the sprint end and the 8 Jan due date. Click the follow-up suggestion to open a bridge. The Broker's confirmation shows "to settle: …"; confirm. Cut to MOBL-8 in Jira: the comment with both owners mentioned and **To settle** | "The Broker doesn't just report. It drafts what the two of us need to settle, from the titles and the deadline, and asks before it posts anything. One comment on each work item: both owners, a bridge person, a 15-minute sync, and the brief." |
| 3:35 | **The loop closes.** Your reply on MOBL-8 mentioning Cassi Owens. A caption, "the next hourly check", then "Did the bridge on MOBL-4 and MOBL-8 work?" and the answer: **Connected**, when it opened, what was to be settled | "Then it keeps going after the chat ends. Every hour it checks the bridges it opened. I replied to Cassi, so this one is Connected. Without a reply, it would nudge the bridge person after two days, with the same brief." |
| 4:05 | **In your workflow.** Move a blocked work item to **In Progress**, for example MOBL-43, which MOBL-40 blocks. Seconds later Faultline Broker comments: who to talk to, why now, and the exact request that opens a bridge. (Afterwards, move it back to To Do.) Then show the three Faultline rules in MOBL's Automation list, and "Which teams need to talk in MOBL?" with the team seams | "It works where the work is. The moment you start blocked work, it tells you who to talk to and stays quiet when there's nothing to say. And it sees the organisation, not just the ticket: which teams depend on each other most and talk least." |
| 4:30 | **Agents as owners, and reuse.** The Sample org (labelled): "Who do I need to talk to before I start PLAT-12 in the sample org?" → MOB-31 (Offline card wallet) is owned by an AI agent, so the Broker names Zoe Laurent, accountable for it. Then the Faultline tab's **Agents** tab: the strip rovo:agent ×1 · rovo:skill ×3 · action ×4 · rovo:mcp ×1 and the graph of who calls which action (if Studio showed the skills, add that shot). Last frame: "the same actions are MCP tools for coding agents" | "When an AI agent owns the other side, it names the human who answers for it. Its skills are reusable by other Rovo agents, and the same actions are MCP tools for coding agents. It runs as you, it never ranks people, and it runs on Atlassian." |
| 4:50 | End card: Faultline, the public demo URL | — |

**Before you record the chapter:**
- **Use the live-loop recording.** If a part is missing, redo only that part live:
  - the bridge: on MOBL-43 → MOBL-47, not MOBL-12 → MC-42, which has comments from 15 Dec;
  - "did it work?": works at any time once the bridge is Connected.
- **Keep the Broker's answers readable:** pause on each answer for 2–3 seconds, and zoom the browser to
  110% if the text is small.
- **Cut anything that didn't work in the live run** (Automation, Studio). Show only what was seen.

## Backup shots

If a live shot fails while recording:
1. Retake with a different fault line.
2. **The Broker (1:50):** if Rovo Chat is down, the public demo's Broker answers "Which dependencies
   could derail the current sprint in MOBL?" from the same live data, through the same read tools. It runs
   on Gemini, not Rovo, so put "public demo: Gemini Broker" on screen.
3. **Jira is down:** the public demo's Sample org runs the same page; label it "public demo site". Its
   headline is the same story: IDN-77 "Rotating refresh tokens (token refresh v2)" blocks PAY-142 "Move
   ledger writes to idempotency keys", Mei Chen and Arjun Mehta, risk 93, bridge Priya Nair.
