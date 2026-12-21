# Faultline: demo video script

For you to record on one-atlas-dzhu, which runs the **production** build since 21 Dec (the build judges
install). The core story runs 3:00; the bonus chapters follow, each with its own title card, and the
whole video ends by 4:50, inside the 5:00 limit.

What is on screen:
- **0:00–1:50, the Sample org** inside Jira's Faultline tab. It is labelled on the page itself; add a
  "sample data" caption for the whole segment. (The real cast didn't run by the Fri 18 cutoff, so the
  sample carries the headline story.)
- **1:50–3:00, live data:** the Broker on MOBL's current sprint, then Claude Code on MOBL-43.
- **3:00–4:50, the bonus chapters:** live (Rovo agent, MCP, Teamwork Graph).
- **Last-resort fallback:** the public demo (https://faultline-demo-gamma.vercel.app), only for a cutaway
  if a live shot fails. Label it "public demo site" on screen.

**Record by Tue 22 Dec.** MOBL's current sprint (Baltimore Sprint 24) ends on 22 Dec; after that the
current sprint is Sprint 25 and the 1:50 answer changes.

## Before you record (10 minutes)

1. **The Faultline tab, Sample org, reset.** In MOBL, open the **Faultline** tab, choose **Sample org**
   and press **Reset the sample** at the bottom, so the headline has no bridge yet. Do this before every
   take.
2. **Two browser windows,** both signed in as you, each at 1280 px wide:
   - the MOBL space's **Faultline** tab;
   - a new Rovo Chat with **Faultline Broker** chosen by name.
3. **A terminal in a folder where Faultline's MCP server is signed in,** with the skill in
   `~/.claude/skills/faultline/`. After the switch to production, an org admin turns the tools on again
   for the new install (Administration › Apps › Sites › one-atlas-dzhu › Connected apps › Faultline ›
   Tools › **Enable tools**), and you run `claude mcp login faultline` again. `claude mcp list` should
   show `faultline: ✔ Connected`, and the tools no longer carry a `_development` suffix.
4. **A fault line with no bridge yet, for the Agents bonus:** MOBL-4 → MOBL-8 if Monday's check didn't
   use it, otherwise MOBL-43 → MOBL-47. Not MOBL-12 → MC-42, which has comments from 15 Dec.
5. **Do not disturb on,** browser zoom at 100%, bookmarks bar hidden.

## The story (3:00)

The banner reads "Sample org (Northwind Pay): demo data computed in your browser with the real Faultline
engine, not your Jira", and the status line "Sample data: Northwind Pay, 5 teams, 13 people, 2 agents. Not
your Jira." Keep both in frame until 1:50. The numbers below were checked on 21 Dec with the engine the
page runs; the sample's dates are fixed, and its "today" is 7 Dec 2026.

| Time | On screen | Voice-over (say it in your own words) |
| --- | --- | --- |
| 0:00 | The Faultline tab on **Sample org**, banner visible. The headline fault line: IDN-77 blocks PAY-142 | "This is Northwind Pay, a sample org. Arjun's payments work, PAY-142, is blocked by Mei's identity change, IDN-77. Jira knows about the link. What it doesn't know is that Arjun and Mei have never said a word to each other. That's where deadlines break." |
| 0:15 | Toggle the map from **What blocks what** to **Who talks to whom**, then **Both layers** | "Faultline lays two maps on top of each other: who needs to talk, because their work depends on each other, and who actually talks, in Jira comments and mentions. On your own site, it reads everything as you, so it only uses what you can see." |
| 0:35 | Open the headline's details | "Risk 93: a blocking link, the Identity 3.2 release nine days out, work on PAY-142 already started, high priority, two teams, and no contact in 90 days. And here's the bridge person, Priya, who has worked with both sides." |
| 1:05 | Click **Open a bridge**. The comment appears in the thread under the fault line: a 15-minute sync for Mei, Arjun and Priya | "One click: Faultline writes this comment on both work items, tags the two owners and Priya, and proposes a 15-minute sync. In the sample it stays on this page; on your own site it's a real Jira comment." |
| 1:25 | About 2 seconds later, Mei's reply appears ("happy to sync"). The line heals and congruence goes from 58% to 74% | "In the sample, the reply is simulated so you can see the whole loop. On a real site, Faultline waits for a real reply, checks every hour, and nudges once after two days if nobody has talked. Faultline's own comments never count as contact." |
| 1:50 | Rovo Chat → Faultline Broker: "Which dependencies could derail the current sprint in MOBL?" | "The same engine is a Rovo agent, on live data. Ask it about your sprint, and it tells you which blockers land after the sprint ends, and who to talk to." (On 21 Dec: Baltimore Sprint 24 ends 22 Dec, and MOBL-4, due 8 Jan, blocks MOBL-8.) |
| 2:20 | Terminal: `claude "implement MOBL-43"`. Claude Code calls `who-to-talk-to` and stops before planning | "And coding agents. Through MCP, Claude Code asks Faultline before it touches a work item. It finds the dependency, names the owner and the risk, and asks you first. Agents change code fast; this keeps them from outrunning the conversation." |
| 2:45 | The page footer ("Faultline shows you only what you can see in Jira. It reports on dependencies and never ranks people."), then a title card with Cataldo, Herbsleb & Carley, CSCW 2006 / ESEM 2008 | "It never ranks people: it shows only the two owners already on a dependency. It's socio-technical congruence, a measure researchers have tied to faster delivery for nearly twenty years, finally inside Jira. Faultline." |

Live numbers come from the screen on the day; don't say one before you've seen it.

## Built for agents: the bonus chapters (3:00–4:50)

Open with a 2-second title card, "Built for agents", then one chapter per bonus, each starting with its
own small title card ("Rovo agent", "MCP", "Teamwork Graph") so a bonus judge can jump straight to it.
YouTube chapters: `docs/youtube-description.md`.

| Time | On screen | Voice-over (in your own words) |
| --- | --- | --- |
| 3:00 | **Rovo agent.** From Monday's screen recording (B5): the question, the Broker's answer, "Open a bridge on MOBL-4 and MOBL-8", the confirmation, then MOBL-8 in Jira with the new comment mentioning both owners. Show the follow-up suggestion under an answer if Rovo displayed it | "The Broker doesn't just report. It offers to act, and acts only after you confirm: one comment on both work items, both owners and a bridge person tagged, a 15-minute sync proposed." |
| 3:25 | "Did the bridge on MOBL-4 and MOBL-8 work?" and the Broker's status answer. If B6 worked: 5 s of the Broker's answer inside Jira (the comment it wrote, or the automation rule's comment) | "Then it checks back on its own: every hour, one nudge after two days if nobody has talked, and Connected when they do. And when the other side is owned by an AI agent, it names the human who answers for it." |
| 3:40 | **MCP.** Terminal: `claude mcp list` with `faultline: ✔ Connected`, then `claude "What in MOBL's backlog isn't ready for the next sprint?"`. Two `find-fault-lines` calls (backlog, current sprint) and the answer | "Coding agents get the same engine over MCP: structured answers, run as you. Here Claude checks the backlog: which items wait on work that lands after the sprint ends, and who owns it. If a gap is risky, it can open a bridge too, but only after you say yes: agents look, people decide." |
| 4:15 | **Teamwork Graph.** The Marketing team's profile showing the link to Marketing Content, then the Faultline tab: the map with "Marketing", the notes line ("Teams come from the Team field where it is set, and otherwise from the Atlassian Team linked to the space, or the space itself."), and a fault line reading "Crosses Team Vault and Marketing" | "Team structure comes from the Teamwork Graph, read as you. It decides what counts as a cross-team dependency, who can bridge inside a team, and who answers for agent-owned work. Next, the graph's pull-request reviews and co-written pages become more 'who talks' signals." |
| 4:45 | End card: Faultline, the public demo URL | (silence, or "Faultline.") |

**Before you record the chapters:**
- **Rovo agent:** use Monday's recording (B5). If it wasn't recorded, open a bridge live on MOBL-43 → MOBL-47
  instead (not MOBL-12 → MC-42, which has comments from 15 Dec).
- **MCP:** dry-run the backlog question once first. If the answer is long, keep the two tool calls and the
  first lines of the answer on screen, and cut.
- **Teamwork Graph:** only if the team link worked (B3, checked by `find-fault-lines` on MC). If it
  didn't, show the notes line and a "Crosses Team …" explanation from MOBL, and say that teams come from
  the Team field or the Teamwork Graph when a team is linked to the space.

## Backup shots

If a live shot fails while recording:
1. Retake with a different fault line.
2. **The Broker (1:50):** if Rovo Chat is down, the public demo's Broker answers "Which dependencies
   could derail the current sprint in MOBL?" from the same live data, through the same read tools. It runs
   on Gemini, not Rovo, so put "public demo: Gemini Broker" on screen.
3. **Jira is down:** the public demo's Sample org runs the same page; label it "public demo site". Its
   headline is the same story: IDN-77 "Rotating refresh tokens (token refresh v2)" blocks PAY-142 "Move
   ledger writes to idempotency keys", Mei Chen and Arjun Mehta, risk 93, bridge Priya Nair.
