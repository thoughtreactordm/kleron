---
taskId: 01M66WPDVMFDW561RZQ0NJ271Z
title: >-
  Recurring and deferred requests: kleron_familiar_schedule, request jobs on
  directives, and the recurring proposal
status: in-review
priority: high
labels:
  - familiar
  - architecture
  - p3
workstream: WS31
workstreamId: WS31-74
dependsOn:
  - 01M66WP4JEV2Q7ACMX73T8Y474
effort: high
order: 38
created: '2026-10-30T17:11:07.889Z'
updated: '2026-10-30T23:59:20.036Z'
---
Spec: [[spec-familiar-p3]] P3, P4, §4.2, §5.

## Change
- **Tool.** `kleron_familiar_schedule({ text, when, directiveId, pins? })` for supervisor turns, where `when: RequestWhen` is `{ kind: 'once', at }` or `{ kind: 'recurring', weekdays, times, zone }`. The supervisor turns the owner's words ("every weekday at 8", "tonight", "3pm tomorrow") into `when` and states it back in its answer. The supervisor prompt gets a short steer for this.
- **Deferred (`once`).** From the owner: a `request` card in a new `scheduled` state, showing its start time and a Cancel action. A one-slot `ScheduleSource` fires it through `openRequest` and removes itself. Table `deferred_requests(id, request_id, at, fired_at)`.
- **Recurring.** Always a **proposal** card (loosen, SK6/S11): "Every weekday at 08:00, under Research: check open PRs and summarize", with Approve / Dismiss. Approving adds a job of the new kind `request` to the directive's schedule (`ScheduledJob.kind: 'upkeep' | 'request'`, with `text` and a pins snapshot). It registers as a `ScheduleSource` (`directive:<id>:job:<jobId>`) and so reuses catch-up, keep-awake, quiet periods, zone and DST handling.
- **Budget.** Each fire charges the directive and its access like any request. A spent cap holds the fire; it catches up once.
- **Directive form.** The Schedule step lists request jobs beside upkeep jobs (edit text and times, enable/disable, delete). Editing a request job's time or text is a re-approval only if it loosens (more fires).
- **Wall clock only.** No cron syntax anywhere; `wallClock.ts` does the slot math.

## Acceptance
- "Every weekday at 8: summarize open PRs" yields a proposal; after Approve it fires at 08:00 and opens a request.
- "Tonight at 11, run the doc-drift check" from the Tell bar creates a scheduled card that fires at 23:00 with no approval.
- A missed recurring slot (machine asleep) catches up once.
- Lint, typecheck and tests pass.
