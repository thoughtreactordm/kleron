---
taskId: 01M66WPYQBWHT04VZ3YDZX5VF6
title: 'Event sources framework, and CI failures on Familiar''s PRs open a request'
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - security
  - p3
workstream: WS31
workstreamId: WS31-76
dependsOn:
  - 01M66WP4JEV2Q7ACMX73T8Y474
effort: high
order: 40
created: '2026-10-30T17:11:25.159Z'
updated: '2026-10-31T00:16:18.111Z'
---
Spec: [[spec-familiar-p3]] P6–P8, §4.4, §5. Replaces the old Watchers design ([[spec-familiar]] §5.5).

## Framework
- `EventSource { id, projectRoot, intervalMs, poll(cursor) }` polled on the host pump per project access, with backoff when idle (default 10 min). Electron-free logic so vitest reaches it ([[vitest-no-electron-stub]]).
- Tables `event_state(source, project_root, cursor, etag, last_polled_at, backoff_until)` and `event_seen(source, key, request_id, at)` for dedupe.
- Each event opens a request through `openRequest` with `source: 'event'` and `origin.event = { source, kind, key, url }`. Text is a host-written headline; the payload is fenced untrusted (D19). `untrustedRequest` counts `event` as untrusted, so auto-filing is capped to directives no broader than Sidekick (P7). `DirectiveMatch` gains `events?: string[]`.
- Event requests open in **Ask** mode (P8): diagnose and propose. A fix run follows the directive's `start-run` tier; outward actions keep one-shot grants.
- **Volume:** per-source daily cap (`familiar.events.dailyCap`, default 10, `tier: 'ungated'`); past it, one "N more" request per source per day. **Quiet periods:** polling continues, requests wait and fold.
- **Switches:** per access, one per source, all off by default, in the project access form. GitHub sources need `gh` auth; reuse the WS31-11 preflight and park the source with a notice if it fails.

## The `ci` source
- Watches branches and PRs Familiar pushed or opened (granted pushes in `audit.jsonl`, chain landings). Polls check runs / workflow runs with `gh api` and ETags.
- A newly failing run opens a request: which PR and check, the failing job's log tail (fenced, clipped), and the ask: is it Familiar's change or flake, and what would fix it. Re-runs that pass later update the same request rather than opening another.

## Acceptance
- With `ci` on, a deliberately failing check on a Familiar PR opens one filed request within one poll interval, with the log tail behind Details. A second poll doesn't duplicate it.
- A prompt-injection line in the log can't file it into a broader directive.
- Lint, typecheck and tests (framework, dedupe, cap folding, ETag handling) pass.
