# Faultline answer fields: one work item

The examples are real answers from the sample org (Northwind Pay, fictional).

## `who-to-talk-to`

```json
{ "dataset": "sample",
  "workItem": "PAY-142",
  "consult": [
    { "workItem": "IDN-77", "relation": "blocks", "owner": "Mei Chen", "ownerIsAgent": false,
      "coordination": "gap", "risk": 93, "bridge": "Priya Nair",
      "deadline": "Release Identity 3.2 on 2026-12-16 (IDN-77)", "workStarted": true },
    { "workItem": "PAY-150", "relation": "blocks", "owner": "Sara Okafor", "ownerIsAgent": false,
      "coordination": "direct", "risk": 0, "bridge": null,
      "deadline": "Due 2026-12-15 (PAY-150)", "workStarted": true } ],
  "verdict": "Before I change code for PAY-142, I should check with Mei Chen (IDN-77): there's little or no recent contact on that dependency." }
```

- `consult`: one entry per dependency, riskiest first. `workItem` is the other side, `owner` the
  person who owns it, `relation` the link type (`blocks` or `relates`).
- `coordination`:
  - `direct`: the two owners talk (shared threads or mentions in 90 days);
  - `via-broker`: they only connect through someone else, named in `bridge`;
  - `gap`: no recent contact;
  - `agent-owned`: an AI agent owns the other side; `accountable` names the human to talk to, or
    says "not known yet";
  - `same-person`: one person owns both sides.
- `risk`: 0 to 100. Link type × deadline urgency × priority × crossing teams, reduced by how much
  the owners already talk. 70+ is urgent, 30+ is an open fault line.
- `deadline`: the earliest of the due date, the sprint's end and the release date, with its source.
- `workStarted`: the blocked work is already in progress.
- `verdict`: a one-line summary for whoever is about to start the work.

## `check-coordination`

```json
{ "dataset": "sample",
  "workItem": "PAY-142",
  "dependencies": [
    { "dependency": "IDN-77 blocks PAY-142", "otherSide": "IDN-77", "owners": ["Mei Chen", "Arjun Mehta"],
      "coordination": "gap", "risk": 93, "open": true,
      "deadline": "Release Identity 3.2 on 2026-12-16 (IDN-77)", "workStarted": true,
      "explanation": "Mei Chen and Arjun Mehta have no shared comment threads or mentions in 90 days. Work on PAY-142 has started while IDN-77 is still open. Crosses Identity and Payments. Best bridge: Priya Nair.",
      "bridge": "Priya Nair" } ] }
```

- `summary`: how many of the item's dependencies need attention.
- `open`: risk 30 or more.
- `explanation`: one or two sentences with the evidence, including the teams the dependency
  crosses. When a team came from the Atlassian Team linked to its space, the explanation says so, for example "Crosses Team Vault and Marketing (Marketing from the Teamwork Graph)."
- `notes` (live data): where the data is partial, or where teams came from (the Team field, an
  Atlassian Team linked to the space, or the space itself).
- Sample answers carry `dataset: "sample"` and a `note`: say they are fictional.
