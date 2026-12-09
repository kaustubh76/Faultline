# Talk map from the Teamwork Graph (check S3b)

Today the talk map comes from Jira REST: for each owner, search their recent work, then read
every comment thread (`src/data/collect.js`). That is dozens of requests per space. The Teamwork
Graph already holds who wrote and who was mentioned in each Jira comment, so one persisted
Cypher query per owner could replace most of those reads. It runs as the viewer, like every
Teamwork Graph call, so the answers are limited to what the viewer can see.

No curated query covers collaboration, so these are **persisted Cypher queries**. They are
registered per app in TWG Labs (Query Builder > Saved queries) from a logged-in browser, and run
with `customQuery(queryKey, queryParams)`.

Relationship names come from the official relationship-type pages (checked 9 Dec 2026):

| Relationship | From | To |
| --- | --- | --- |
| `atlassian_user_created_jira_work_item_comment` | AtlassianUser | JiraWorkItemComment |
| `atlassian_user_mentioned_in_jira_work_item_comment` | AtlassianUser | JiraWorkItemComment |
| `jira_work_item_has_jira_work_item_comment` (name taken from the docs URL; check it in the Query Builder) | JiraWorkItem | JiraWorkItemComment |

`JiraWorkItemComment` has `createdAt` (DateTime). The scopes are already in the manifest:
`read:graph:user:atlassian`, `read:graph:issue-comment:jira` and `read:graph:issue:jira`.

## T1: does the graph have your comments?

Params: `userAri` (ARI) = `ari:cloud:identity::user/<your account id>`

```cypher
MATCH (u:AtlassianUser {ari: $userAri})-[:atlassian_user_created_jira_work_item_comment]->(c:JiraWorkItemComment)
RETURN c
LIMIT 10
```

## T2 (`faultline_talkmap`): everyone who shares a comment thread with one person, last 90 days

Params: `userAri` (ARI)

```cypher
MATCH (a:AtlassianUser {ari: $userAri})-[:atlassian_user_created_jira_work_item_comment]->(ca:JiraWorkItemComment)<-[:jira_work_item_has_jira_work_item_comment]-(w:JiraWorkItem)-[:jira_work_item_has_jira_work_item_comment]->(cb:JiraWorkItemComment)<-[:atlassian_user_created_jira_work_item_comment]-(b:AtlassianUser)
WHERE ca.createdAt > datetime() - duration('P90D')
  AND cb.createdAt > datetime() - duration('P90D')
  AND b.ari <> $userAri
RETURN DISTINCT b, w
LIMIT 100
```

## T3 (`faultline_mentions`): who this person @mentioned in a comment, last 90 days

Params: `userAri` (ARI)

```cypher
MATCH (a:AtlassianUser {ari: $userAri})-[:atlassian_user_created_jira_work_item_comment]->(c:JiraWorkItemComment)<-[:atlassian_user_mentioned_in_jira_work_item_comment]-(b:AtlassianUser)
WHERE c.createdAt > datetime() - duration('P90D')
RETURN DISTINCT b, c
LIMIT 100
```

## What decides S3b

- **T1 returns your comments:** the graph has Jira comments on this site.
- **T2 and T3 return the people you expect** (compare with the REST talk map for the same person): the talk map can come from the graph.
  - Save T2 and T3 for the Faultline app and send me the query keys.
  - The probe then calls them through `customQuery` from the app. A new query returns `QUERY_NOT_FOUND` for about a minute.
- **If the Query Builder rejects a name or the `WHERE` clause:** note the error text. The comment-to-work-item relationship and the `createdAt` filter are the parts still unverified.
