---
name: open-a-bridge
description: Open a Faultline bridge on a risky cross-team dependency in Jira, after the person confirms. Faultline comments on both work items, mentions both owners and the suggested bridge person, proposes a 15-minute sync, and follows up on its own. Use for "open a bridge on PROJ-1 and PROJ-2", "get these two owners talking", or "set up a sync for this dependency".
compatibility: Needs the Faultline app installed on the Jira site. Comments are posted as the person asking, so they need permission to comment on both work items.
allowed-tools: open-bridge
metadata:
  app: Faultline
  writes: One comment on each of the two work items, as the person asking
---

# Open a bridge on a fault line

A bridge is how Faultline turns a fault line (a dependency whose owners aren't talking) into a
conversation. **`open-bridge`** writes to Jira, so it runs only after the person says yes.

## Before calling it

1. Make sure you have the two work item keys of one dependency: the work item that blocks
   (`fromKey`) and the one that is blocked (`toKey`). If you are unsure which side blocks, either
   order works: Faultline uses the dependency's own direction.
2. Say exactly what will happen, then ask for a yes: "I'll comment on PROJ-1 and PROJ-2, mention
   both owners and the bridge person, and propose a 15-minute sync. Go ahead?"
3. Never open a bridge on the sample org (Northwind Pay, keys such as PAY-142): it is fictional, and
   the action refuses.

## After calling it

- `opened: true`: say which work items now have the comment (`commentedOn`), and that Faultline
  checks back by itself: it nudges the bridge person once after two days if the owners still
  haven't talked, and marks the bridge Connected once one owner mentions the other in a Jira comment.
- `alreadyOpen: true`: a bridge is already open on this dependency, so nothing new was posted. Say so.
- `error`: pass the sentence on. "No open dependency between X and Y." means the two work items
  aren't linked by a dependency: ask the person to check the keys.

The answer is described in [references/answer-fields.md](references/answer-fields.md).

## Rules

- One bridge per confirmation. Never open bridges in bulk.
- Name the work items, never judge the people: the comment is an invitation to talk, not a report.
- To find which dependency deserves a bridge first, use the `check-dependencies-before-work` or
  `review-sprint-coordination` skill.
