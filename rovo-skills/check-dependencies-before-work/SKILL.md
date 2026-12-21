---
name: check-dependencies-before-work
description: Before someone starts, picks up or changes a Jira work item, check its cross-team dependencies with Faultline and say who they need to talk to first, how risky each dependency is, and who can bridge the two owners. Use for "who should I talk to before I start PROJ-123", "what does this work item depend on", "is anyone blocking me", or "who owns the other side".
compatibility: Needs the Faultline app installed on the Jira site. Reads run as the person asking, so answers only use what they can see in Jira.
allowed-tools: who-to-talk-to check-coordination
metadata:
  app: Faultline
  data: Jira work item links, assignees, comments and mentions (90 days), sprints, releases, Atlassian Teams
---

# Check a work item's dependencies before work starts

A dependency between two work items is a **fault line** when the two people who own them are not
talking: no shared comment threads and no @mentions in Jira in the last 90 days. That is where late
surprises come from. This skill finds them for one work item and turns them into a next step.

## Which action

- **`who-to-talk-to`** with `issueKey`: the people to consult before working on the item, riskiest
  first, plus a one-line `verdict`. Use it when someone is about to start or change the work.
- **`check-coordination`** with `issueKey`: every dependency of the item, both owners, whether they
  talk, the risk, and a plain explanation. Use it when someone asks what the item depends on, or why
  a dependency is risky.

If the person is looking at a work item and doesn't name one, leave `issueKey` empty: the action
uses the work item on screen. If there is no work item at all, ask for the key.

For the fictional sample org (Northwind Pay, keys such as PAY-142), pass `dataset: "sample"` and say
clearly that the answer is sample data.

## How to answer

1. Lead with the riskiest dependency: which work item, who owns it, and the risk (0 to 100).
   Risk 70 or more with `coordination: "gap"` means stop and talk first. 30 to 69 is worth a quick
   check. Below 30 is fine.
2. Give the evidence in one sentence: the deadline (`deadline` says whether it is a due date, a
   sprint end or a release, so use its words) and the fact that the owners have no recent contact
   in Jira. If `workStarted` is true, say the blocked work has already started: that is when the
   conversation is most urgent.
3. End with one concrete next step: a 15-minute sync with the other owner, joined by the `bridge`
   person when there is one. For `coordination: "agent-owned"` work, name the `accountable` human
   instead of the agent; if it says "not known yet", suggest asking the agent's team.
4. Offer to open a bridge (the `open-a-bridge` skill) on a risky gap. Never open one without the
   person's yes.

The fields are described in [references/answer-fields.md](references/answer-fields.md).

## Rules

- Never invent people, keys, counts or risks: everything comes from the actions.
- Talk about the dependency and the work. Never rank or judge people.
- `notes` mean the data is partial (a time budget or a permission). Say so in one line.
- An `error` such as "PROJ-999 doesn't exist, or you can't see it." is not "no dependencies": pass
  it on and ask for the right key.
- Present risk as an early warning, not a prediction of dates.
