# Faultline: demo video script (draft)

For you to record. The core story runs 3:00, inside the 5:00 limit; judges may stop at 3:00, so the
bonus segments come after it, each with its own title card.

Everything on screen is live:
- **Payments story:** the NW Payments, NW Identity and NW Platform spaces that `npm run cast` creates on
  one-atlas-dzhu, with your account and the two persona accounts writing real comments.
- **Sprint question:** MOBL.
- **Last-resort fallback:** the public demo (https://faultline-demo-gamma.vercel.app), used for a cutaway
  only if a live shot fails. It opens on the same live demo Jira data, so label it "public demo site" on
  screen; only its Sample org view is "sample data".

Work item keys are given at seeding. Fill them in from `npm run cast` output, then check the steps below
against the live page before recording.

## Before you record (10 minutes)

1. **The cast is seeded and fresh.** If a rehearsal opened the bridge, run `npm run cast -- reset`, then
   `npm run cast`, so the headline fault line has no bridge yet.
2. **Two browser windows,** both signed in as you, each at 1280 px wide:
   - the NW Payments space's **Faultline** tab;
   - Rovo Chat with **Faultline Broker**.
3. **A terminal in a folder where Faultline's MCP server is signed in,** with the skill in
   `~/.claude/skills/faultline/`. Check that `claude mcp list` shows `faultline: ✔ Connected`.
4. **A second terminal,** ready to run `npm run cast -- reply`.
5. **Do not disturb on,** browser zoom at 100%, bookmarks bar hidden.

## The story (3:00)

| Time | On screen | Voice-over (say it in your own words) |
| --- | --- | --- |
| 0:00 | A Jira work item, "Move ledger writes to idempotency keys", showing "is blocked by Rotating refresh tokens" | "Jira knows this payments work is blocked by an identity change. What it doesn't know is that the two people who own them have never said a word to each other. That's where deadlines break." |
| 0:15 | The Faultline tab. Toggle the map from **What blocks what** to **Who talks to whom**, then **Both layers** | "Faultline lays two maps on top of each other: who needs to talk, because their work depends on each other, and who actually talks, in Jira comments and mentions. It reads everything as you, so it only uses what you can see." |
| 0:35 | The fault lines list. The headline one is red. Open its details | "Every dependency where the owners don't talk is a fault line. This one is risk *[n]*: a blocking link, a deadline in *[n]* days, high priority, two teams, and no contact in 90 days. And here's the bridge person, Priya, who has worked with both of them." |
| 1:05 | Click **Open a bridge**. Cut to the work item, where the comment has appeared, mentioning both owners and Priya | "One click: Faultline comments on both work items, tags the owners and Priya, and suggests a 15-minute sync. It follows up once after two days if nobody's talked." |
| 1:25 | Second terminal: `npm run cast -- reply`. Back on the page, press **Refresh**: the line turns green and the congruence number goes up | "When Mei actually replies, that's real contact, and the fault line heals. Faultline's own comments never count." |
| 1:50 | Rovo Chat → Faultline Broker: "Which dependencies could derail the current sprint in MOBL?" | "The same engine is a Rovo agent. Ask it about your sprint, and it tells you which blockers land after the sprint ends, and who to talk to." |
| 2:20 | Terminal: `claude "implement <ledger key>"`. Claude Code calls `who-to-talk-to` and stops before planning | "And coding agents. Through MCP, Claude Code asks Faultline before it touches a work item. It finds the dependency, names the owner and the bridge person, and asks you first. Agents change code fast; this keeps them from outrunning the conversation." |
| 2:45 | The page footer ("Faultline shows you only what you can see in Jira. It reports on dependencies and never ranks people."), then a title card with Cataldo, Herbsleb & Carley, CSCW 2006 / ESEM 2008 | "It never ranks people: it shows only the two owners already on a dependency. It's socio-technical congruence, a measure researchers have tied to faster delivery for nearly twenty years, finally inside Jira. Faultline." |

Numbers in *[brackets]* come from the live page on the day; don't say them before you've seen them.

## Bonus segments (after 3:00, about 30 s each)

1. **Best Agents:** the Broker answering "What in the backlog depends on another team?". Then open-bridge
   asking for confirmation before it writes.
2. **Best app with Atlassian MCP:** `claude mcp list` showing Faultline connected, then the
   `who-to-talk-to` tool call and its JSON answer, then the skill file.
3. **Teamwork Graph:** the notes line showing where teams came from (the Team field on this site, since
   its teams service answers 403), and the code path that asks the Teamwork Graph first, as the user.

## Backup shots

If a live shot fails while recording:
1. Retake with a different fault line.
2. **The bridge moment (1:05–1:50):** if it fails again, cut to the public demo's **Sample org**, with
   "sample data" on screen. Its headline is the same story: IDN-77 "Rotating refresh tokens (token
   refresh v2)" blocks PAY-142 "Move ledger writes to idempotency keys", Mei Chen and Arjun Mehta, risk
   93, bridge Priya Nair. The page code is the same, its dates use a fixed "now", and nothing is written
   to Jira. Change the voice-over for that cut:
   - say "Arjun", not "you", and use the keys PAY-142 and IDN-77;
   - there is no `npm run cast -- reply` and no Refresh: Mei's reply arrives by itself about 2 s after
     the bridge opens, and the line heals then.
3. **The Broker (1:50):** if Rovo Chat is down, the public demo's Broker answers "Which dependencies
   could derail the current sprint in MOBL?" from the same live data, through the same read tools. It runs
   on Gemini, not Rovo, so put "public demo: Gemini Broker" on screen.
