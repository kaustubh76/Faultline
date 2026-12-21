# Faultline answer fields: `open-bridge`

Inputs: `fromKey` (the work item that blocks) and `toKey` (the one that is blocked). Either order
works.

Opened:

```json
{ "opened": true, "alreadyOpen": false, "commentedOn": ["MOBL-4", "MOBL-8"],
  "followUp": "Faultline checks back in two days." }
```

Already open (nothing new posted):

```json
{ "opened": false, "alreadyOpen": true, "commentedOn": ["MOBL-4", "MOBL-8"],
  "followUp": "Faultline checks back in two days." }
```

Refused:

```json
{ "error": "No open dependency between PROJ-1 and PROJ-9." }
```

- `commentedOn`: the blocking work item first, then the blocked one. Each gets one comment that
  mentions both owners and the bridge person, when there is one.
- The bridge's later status (`open`, `nudged`, `connected`, `stale`) shows in `openBridges` in
  `find-fault-lines`: nudged once after 48 hours without contact, connected once one owner mentions the other in a comment
  (Faultline's own comments never count), stale after 7 days.
