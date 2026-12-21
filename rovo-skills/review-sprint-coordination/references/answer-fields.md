# Faultline answer fields: a space, a sprint, the backlog or an epic

## `find-fault-lines`

A real answer from the sample org (Northwind Pay, fictional), first fault line only:

```json
{ "dataset": "sample",
  "note": "Sample data: Northwind Pay, a fictional org that ships with Faultline. Not your Jira.",
  "space": "Northwind Pay (all teams)",
  "congruence": "58%",
  "trend": [ { "week": "2026-11-09", "congruence": "26%" }, { "week": "2026-11-16", "congruence": "40%" } ],
  "dependencies": 8,
  "openFaultLines": 3,
  "faultLines": [
    { "dependency": "IDN-77 blocks PAY-142", "risk": 93, "state": "gap", "due": "2026-12-16",
      "deadline": "Release Identity 3.2 on 2026-12-16 (IDN-77)", "workStarted": true,
      "explanation": "Mei Chen and Arjun Mehta have no shared comment threads or mentions in 90 days. Work on PAY-142 has started while IDN-77 is still open. Crosses Identity and Payments. Best bridge: Priya Nair.",
      "bridge": "Priya Nair" } ],
  "openBridges": [],
  "notes": [] }
```

- `congruence`: the share of needed coordination that is happening. "n/a" means the view has no
  dependencies at all.
- `trend`: congruence for each of the last five weeks.
- `dependencies`: how many dependencies the view holds; `openFaultLines`: how many have risk 30+.
- `faultLines`: up to eight, riskiest first (in a sprint or epic view, what could derail it first).
  - `state`: `gap` (no recent contact), `via-broker` (they connect only through `bridge`),
    `agent-owned` (an AI agent owns a side; `accountableHuman` names the person to talk to).
  - `deadline`: the earliest of the due date, the sprint's end and the release, with its source.
  - `workStarted`: the blocked work has already started.
  - `explanation`: the evidence in one or two sentences, including the teams it crosses. When a team came from
    the Atlassian Team linked to its space, it says so ("Marketing from the Teamwork Graph").
  - `bridge`: someone in recent contact with both owners, or null.
- `openBridges`: bridges Faultline has opened in this view, with `status` (`open`, `nudged`,
  `connected`, `stale`). Use it to answer "did it work?".
- `notes`: partial data (a time budget or a permission), or where teams came from.

## Sprint, backlog and epic views

With `sprint` or `epic`, the answer also has a `window`, and each fault line says whether the work
it waits on lands in time:

```json
{ "window": {
    "about": "Work items in MOBL in the current sprint.",
    "sprint": "current",
    "sprints": [ { "name": "<sprint name>", "ends": "<date>", "daysLeft": 1, "workItems": 17 } ],
    "workItems": 17,
    "lateBlockers": 1 },
  "faultLines": [
    { "dependency": "<blocker> blocks <blocked>", "risk": 77,
      "blockerDeadline": "Due <date> (<blocker>)", "beforeSprintEnds": false } ] }
```

- `window.about`: what the view covers. `window.sprints`: each sprint's name, end date, `daysLeft`
  (below zero means the end has passed) and work item count. `window.epic`: the epic's key,
  summary, end date and `daysLeft`.
- `blockerDeadline`: when the work waited on is planned to land, or null if it isn't planned.
- `beforeSprintEnds` / `beforeEpicEnds`: false when that work lands after the end, or isn't planned.
- `blockerOverdue: true`: the work waited on is still open after its own deadline.
- `window.lateBlockers`: how many fault lines could derail the sprint or epic.
