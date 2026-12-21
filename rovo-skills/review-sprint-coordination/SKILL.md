---
name: review-sprint-coordination
description: Review a Jira space, a sprint, the backlog, an epic or the person's own work for cross-team dependencies whose owners are not talking, using Faultline. Lists the fault lines that could derail the sprint or epic first, with risk, deadline, evidence and a bridge person. Use for sprint planning, standups, refinement, "what could derail the current sprint", "is the backlog ready", or "which of my dependencies need a conversation".
compatibility: Needs the Faultline app installed on the Jira site. Reads run as the person asking, so answers only use what they can see in Jira.
allowed-tools: find-fault-lines check-coordination
metadata:
  app: Faultline
  data: Jira work item links, assignees, comments and mentions (90 days), sprints, epics, releases, Atlassian Teams
---

# Review coordination across a sprint, a space or an epic

Faultline compares two maps: which work items depend on each other (who needs to talk), and which
owners actually talk in Jira (shared comment threads and @mentions, 90 days). Each dependency whose
owners don't talk is a **fault line**, scored 0 to 100. **Congruence** is the share of needed
coordination that is happening.

## Which action

**`find-fault-lines`** answers for one view. Choose its inputs from the question:

| The person says | Inputs |
| --- | --- |
| "this space", "MOBL" | `projectKey` (leave empty for the space they are in) |
| "my work", "my dependencies", "before I start my sprint" | `scope: "mine"` |
| "current sprint", "could derail the sprint" | `sprint: "current"` with a space, or with `scope: "mine"` |
| "next sprint", "sprint planning" | `sprint: "next"` |
| "backlog", "refinement", "before we pull it in" | `sprint: "backlog"` |
| "epic MOBL-2" | `epic: "MOBL-2"` (can be combined with a sprint) |
| "the sample", "Northwind Pay" | `dataset: "sample"`, and say it is fictional |

A sprint needs a space or `scope: "mine"`: if neither is known, ask which space.

Then use **`check-coordination`** with `issueKey` when the person asks about one of the fault lines
in more detail.

## How to answer

1. One line on the view: what it covers (`window.about`), congruence, and how many fault lines are
   open. If `congruence` is "n/a", the view has no dependencies at all: say that, and don't present
   it as good coordination. Offer the sample org if they want to see what Faultline finds.
2. In a sprint or epic view, lead with what could derail it: `blockerOverdue: true` (the work waited
   on is already past its own deadline), or `beforeSprintEnds` / `beforeEpicEnds` false (it lands
   after the end, or isn't planned: `blockerDeadline` is null). Name the blocker's deadline.
   `window.sprints` gives each sprint's end date and `daysLeft`; `window.lateBlockers` counts them.
3. For each fault line worth raising (at most five): the dependency, the risk, the deadline in its
   own words, and the evidence from `explanation`. Say when `workStarted` is true.
4. End with a concrete next step: the `bridge` person and a 15-minute sync on the riskiest one, or
   the `accountableHuman` for agent-owned work. Offer to open a bridge (the `open-a-bridge` skill),
   and report `openBridges` when asked whether an earlier bridge worked.

The fields are described in [references/answer-fields.md](references/answer-fields.md).

## Rules

- Never invent people, keys, counts or risks: everything comes from the actions.
- Talk about teams and work, never about individuals' habits. Never rank or judge people.
- `notes` mean the data is partial (a time budget or a permission) or say where teams came from.
  Mention partial data in one line.
- An `error` such as "There's no space NOPE, or you can't see it." is not "no fault lines": pass it
  on and ask for the right key.
- Present risk as an early warning, not a prediction of dates.
