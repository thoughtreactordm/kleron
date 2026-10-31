---
taskId: 01M66WQPQMCTHEJR0CP0ZFA8ZX
title: >-
  Push relay (ntfy): approvals, parked runs, finished requests and the brief
  reach your phone
status: in-review
priority: medium
labels:
  - familiar
  - p3
workstream: WS31
workstreamId: WS31-80
dependsOn:
  - 01M66WNVCMVXE97YNE9Y4V1J85
effort: medium
order: 44
created: '2026-10-30T17:11:49.745Z'
updated: '2026-10-31T01:00:55.013Z'
---
Spec: [[spec-familiar-p3]] P9, §4.5; [[spec-familiar]] §9 (titles and counts only). Open question 3 (deep links) is settled on this card; default is no click target until a `kleron://` handler exists.

## Change
- **Settings** (Settings → Familiar → Push): `familiar.push.enabled` (default off, `tier: 'ungated' // sub-setting of familiar.enabled`), and one switch each for approval needed, run parked or failed, request finished, brief ready. Server URL, topic and optional access token are stored in `SecretsService`. A **Send test** button.
- **Delivery** in `notifier.ts`: an ntfy-compatible HTTP POST (title, message as a count line, priority, tags). Approvals get high priority. No bodies, payloads, diffs or file names. One retry, then a diagnostics log line; never blocks a run.
- **Routing.** Push sends regardless of window visibility (it's for when you're away), unless the access's `channels` doesn't include `push`.
- `familiar.enabled` off sends nothing.

## Acceptance
- With a test topic, an approval and a finished request each arrive on a phone within seconds, with no content beyond titles.
- Lint (including the settings tier test) and typecheck pass.
