---
taskId: 01M66WP4JEV2Q7ACMX73T8Y474
title: >-
  Scheduled work opens requests: the brief, upkeep and catalog changes report as
  reply-able threads
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p3
workstream: WS31
workstreamId: WS31-73
dependsOn:
  - 01M66WNVCMVXE97YNE9Y4V1J85
effort: high
order: 37
created: '2026-10-30T17:10:58.379Z'
updated: '2026-10-30T23:33:04.288Z'
---
Spec: [[spec-familiar-p3]] P1, P2, §4.1.

## Change
- **One host entry.** `openRequest({ source, text, directiveId, pins?, origin })` in the engine, the same path `supervise` takes for a Tell: a `request` card, filing (explicit for schedules: the job's own directive), and a first supervisor turn. `RequestCardFields` gains `origin: RequestOrigin` (`schedule: { sourceId, slotAt, catchUp? }`).
- **Brief.** After `produceBrief` writes the brief (narrative + details from WS31-70), open a request whose first update is the brief, marked `digest` so the feed pins it until read. Replies continue the request's supervisor session with the brief in its context. The Brief tab keeps history.
- **Upkeep.**
  - Collect templates run in the host as today. Their new and resolved findings, and the triage cards filed, become the request's first update (`card` attachments).
  - Agent templates (doc drift) start their run under the request (`request_id`), keeping `UPKEEP_RUN_TIERS`.
  - With nothing new and nothing resolved, no request is opened.
- **Catalog refresh.** Opens a request only when the diff is non-empty.
- **Catch-up.** One per source as today; its request headline says it is a catch-up.
- **Feed.** Retire the old `digest`-only and upkeep card paths that these replace; keep reading existing cards.

## Acceptance
- The morning brief arrives as a pinned request; replying "why did WS31-58 fail?" gets an answer in the same thread.
- An upkeep scan with findings opens a request with the cards attached; an empty scan opens nothing.
- Lint, typecheck and tests pass.
