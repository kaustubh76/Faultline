---
name: faultline
description: Before changing code or starting work on a Jira work item, check its cross-team dependencies with the Faultline MCP tools and tell the developer who they need to talk to. Use when the user says "implement PROJ-123", "pick up", "start on", or asks who owns a dependency.
---

# Faultline: check who to talk to before you build

Faultline is a Forge app for Jira. It compares two maps of an organisation: which work items
depend on each other, and which people actually communicate in Jira (shared comment threads and
@mentions in the last 90 days, with Atlassian Teams or the Jira Team field to tell teams apart).
Deadlines come from due dates, sprint ends and release dates. A dependency whose
owners are not talking is a **fault line**: the most likely place for a late surprise. Everything
is computed as you, so it only uses what you can see.

## Setup (once)

1. An Atlassian admin installs Faultline, then turns on its tools in Atlassian Administration:
   **Apps > Sites > your site > Connected apps > Faultline > Tools** (off by default; MCP also
   needs Rovo on the site). Until then, the client reports that an admin must enable external
   MCP access for the app.
2. Add the app's MCP endpoint to your agent. In Claude Code, in the folder you work in:

```bash
claude mcp add --transport http faultline https://mcp.atlassian.com/forge/bc746c7d-ea02-4923-90db-b8e49ec83118
```

3. Sign in from that same folder. Until you do, the server shows "Needs authentication" and its
   tools don't appear.

```bash
claude mcp login faultline
```

   Or, inside `claude`, run `/mcp`, choose `faultline`, then **Authenticate**. Approve in the
   browser, then check that the line starting with `faultline:` in `claude mcp list` says
   `✔ Connected`. A `claude.ai Atlassian` line is Atlassian's own MCP server, not Faultline.

Your client may show the tools with a prefix (for example `faultline__who-to-talk-to`), and a
development or staging install adds the environment as a suffix (`who-to-talk-to_development`).
The names below are the tool keys; call whichever form your client lists.

## Tools

| Tool | Input | Use it for |
| --- | --- | --- |
| `who-to-talk-to` | `issueKey` | Before writing code for a work item: who owns each dependency, whether you are in contact, risk, a bridge person, and a one-line `verdict` |
| `check-coordination` | `issueKey` | One work item's dependencies, with an explanation for each |
| `find-fault-lines` | `projectKey`, `scope`, `sprint`, `epic` (all optional) | A space-wide view: congruence score and the open fault lines (risk 30+). `scope: "mine"` (or no space at all) covers the developer's own open work items, across spaces. `sprint: "current"`, `"next"` or `"backlog"` narrows it to a sprint or the backlog (with a space, or `scope: "mine"`); `epic: "PROJ-12"` to an epic and its children |
| `open-bridge` | `fromKey`, `toKey` (either order) | **Writes to Jira.** Only after the developer says yes: comments on both work items as them, mentions both owners and the bridge person, and proposes a 15-minute sync. Faultline follows up by itself |

Every read tool also takes `dataset: "sample"` to answer from Northwind Pay, a fictional sample
org that ships with Faultline (try `PAY-142`). Answers from it say so; never present them as real.

## Workflow

1. When asked to implement or start a work item (a key like `PAY-142`), call `who-to-talk-to`
   with that key **before** planning or editing code.
2. Read `consult`, sorted by `risk` (0 to 100):
   - `coordination: "direct"` means the owners talk. Mention it in one line at most.
   - `"gap"` with `risk >= 70`: stop and tell the user, in one or two sentences, which work item,
     who owns it, and that they have had no recent contact. Suggest the `bridge` person.
   - `owner` is the person who owns the other work item: that's who to talk to.
   - `"agent-owned"`: an AI agent owns the other side. Tell the user a human needs to own the
     conversation, and name the `accountable` human. If it says "not known yet", say so and
     suggest asking the agent's team. `accountable` appears only on agent-owned work.
   - `"via-broker"`: they only connect through someone else. Mention the bridge.
   - `deadline` says when the dependency bites and why ("Sprint 12 ends 2026-12-18 (APP-1)");
     `workStarted: true` means the blocked work has already begun. Both make it more urgent.
3. On a `"gap"` or `"via-broker"` with `risk >= 70`, offer to open a bridge: "Want me to open a
   bridge on IDN-77 and PAY-142? I'd comment on both work items, as you, to propose a 15-minute
   sync." Call `open-bridge` with the two keys **only after the developer says yes**, then say
   which work items got the comment (`commentedOn`). `alreadyOpen: true` means a bridge was already
   open and nothing new was posted. Never on the sample (`dataset: "sample"`): it is fictional.
4. Ask whether to continue, then proceed. Never block on a low-risk item.
5. If the change touches an interface the other work item depends on (an API, a schema, a token
   format), add that to the note: it is the thing to confirm with the other owner.

## Before you pull a backlog item into the sprint

When the developer asks what to pick up next, or whether a backlog item is ready for the sprint:

1. Call `find-fault-lines` with `{ "projectKey": "PROJ", "sprint": "backlog" }` (or with the
   `epic` they are working through). Each fault line has `blockerDeadline`: when the work it waits
   on is planned to land, or `null` if it isn't planned at all.
2. Call it again with `"sprint": "current"`. `window.sprints` gives the sprint's name, end date
   and `daysLeft`. A backlog item whose blocker lands after that date, or has no date, isn't ready:
   say so, name the other owner and the `bridge` person, and suggest settling it first.
3. In a sprint view, `beforeSprintEnds: false` marks the dependencies that could derail the sprint
   already under way; they come first. `blockerOverdue: true` means the work waited on is still
   open after its own deadline. `window.lateBlockers` counts them.

## Example

User: implement PAY-142

You call `who-to-talk-to` with `{ "issueKey": "PAY-142" }` and get:

```json
{ "workItem": "PAY-142", "consult": [
  { "workItem": "IDN-77", "relation": "blocks", "owner": "Mei Chen", "ownerIsAgent": false,
    "coordination": "gap", "risk": 93, "bridge": "Priya Nair" } ],
  "verdict": "Before I change code for PAY-142, I should check with Mei Chen (IDN-77): there's little or no recent contact on that dependency." }
```

You reply: "Before I start: PAY-142 is blocked by IDN-77 (rotating refresh tokens), owned by Mei Chen
in Identity, and the two of you have no shared comment threads or mentions in Jira in 90 days. Priya Nair has
worked with both of you. Worth a 15-minute sync on the token format first. Want me to go ahead with
the parts that don't depend on it?"

## Rules

- Talk about the dependency and the work, never judge or rank people.
- `open-bridge` is the only tool that writes. Call it once per yes, for one dependency, and
  never on your own initiative.
- If the tools return `notes`, the data is partial (for example a missing permission). Say so.
- If a tool returns an `error` (for example "PROJ-999 doesn't exist, or you can't see it."),
  tell the user. Never read an error as "no dependencies".
- `congruence: "n/a"` means the view has no dependencies at all, which is not the same as
  perfect coordination.
