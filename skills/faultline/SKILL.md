---
name: faultline
description: Before changing code or starting work on a Jira work item, check its cross-team dependencies with the Faultline MCP tools and tell the developer who they need to talk to. Use when the user says "implement PROJ-123", "pick up", "start on", or asks who owns a dependency.
---

# Faultline: check who to talk to before you build

Faultline is a Forge app for Jira. It compares two maps of an organisation: which work items
depend on each other, and which people actually communicate (shared comment threads, PR reviews,
meetings, from the Atlassian Teamwork Graph). A dependency whose owners are not talking is a
**fault line**: the most likely place for a late surprise.

## Setup (once)

1. An Atlassian admin installs Faultline, then turns on its tools in Atlassian Administration:
   **Apps > Sites > your site > Connected apps > Faultline > app details** (off by default).
2. Add the app's MCP endpoint to your agent. In Claude Code:

```bash
claude mcp add --transport http faultline https://mcp.atlassian.com/forge/<faultline-app-uuid>
```

3. The first call opens an OAuth consent screen: pick your site and approve the tools.

Your client may show the tools with a prefix (for example `faultline__who-to-talk-to`); the names
below are the tool keys.

## Tools

| Tool | Input | Use it for |
| --- | --- | --- |
| `who-to-talk-to` | `issueKey` | Before writing code for a work item: who owns each dependency, whether you are in contact, risk, and a bridge person |
| `check-coordination` | `issueKey` | Same data, when the user asks about one work item's dependencies |
| `find-fault-lines` | `projectKey` (optional) | A space-wide view: congruence score and the riskiest fault lines |

## Workflow

1. When asked to implement or start a work item (a key like `PAY-142`), call `who-to-talk-to`
   with that key **before** planning or editing code.
2. Read `consult`, sorted by `risk` (0 to 100):
   - `coordination: "direct"` means the owners talk. Mention it in one line at most.
   - `"gap"` with `risk >= 70`: stop and tell the user, in one or two sentences, which work item,
     who owns it, and that they have had no recent contact. Suggest the `bridge` person.
   - `"agent-owned"`: an AI agent owns the other side. Tell the user a human needs to own the
     conversation, and name the accountable human if one is given.
   - `"via-broker"`: they only connect through someone else. Mention the bridge.
3. Ask whether to continue, then proceed. Never block on a low-risk item.
4. If the change touches an interface the other work item depends on (an API, a schema, a token
   format), add that to the note: it is the thing to confirm with the other owner.

## Example

User: implement PAY-142

You call `who-to-talk-to` with `{ "issueKey": "PAY-142" }` and get:

```json
{ "workItem": "PAY-142", "consult": [
  { "workItem": "IDN-77", "relation": "blocks", "owner": "Mei Chen", "ownerIsAgent": false,
    "coordination": "gap", "risk": 93, "bridge": "Priya Nair" } ] }
```

You reply: "Before I start: PAY-142 is blocked by IDN-77 (rotating refresh tokens), owned by Mei Chen
in Identity, and you have had no shared threads, reviews or meetings in 90 days. Priya Nair has
worked with both of you. Worth a 15-minute sync on the token format first. Want me to go ahead with
the parts that don't depend on it?"

## Rules

- Talk about the dependency and the work, never judge or rank people.
- Do not call `open-bridge` from a coding agent; that posts comments in Jira and is for the
  Faultline Broker agent after a person confirms.
- If the tools return `notes`, the data is partial (for example a missing permission). Say so.
