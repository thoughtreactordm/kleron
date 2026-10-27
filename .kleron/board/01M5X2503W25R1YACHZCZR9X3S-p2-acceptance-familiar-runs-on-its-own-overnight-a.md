---
taskId: 01M5X2503W25R1YACHZCZR9X3S
title: >-
  P2 acceptance: Familiar runs on its own overnight and briefs you in the
  morning
status: in-review
priority: medium
labels:
  - familiar
  - verification
workstream: WS31
workstreamId: WS31-24
dependsOn:
  - 01M5X225KP30M1JD4H6FBZGBVN
  - 01M5X22H7TNDZVNCMRVX6A1HJ7
  - 01M5X231AV9F419QJ41X9NPMTC
  - 01M5X23BX7YXXK8MEPTV8RDTBF
  - 01M5X23TDEF12YTJQ6JJJS19A4
  - 01M5X2444ZA7D8DF92ZRP16CBA
  - 01M5X24D0A77RFET1FM9SXN8V4
  - 01M5X24Q6DPEQ568AZHRETEGRS
effort: medium
order: 1
created: '2026-10-26T21:34:03.898Z'
updated: '2026-10-27T19:20:20.078Z'
---
**Goal:** Prove P2 end to end in the real app, the same way WS31-14 proved P1. Spec: [[spec-familiar]] §12 P2.

### Scenario (Linux dev instance, [[runs-app-from-main-checkout]])
1. Enable Familiar with keep-awake, close-to-tray and start-at-login on. Close the window, and Kleron stays in the tray. Launch again, and the existing window comes back.
2. On an active mandate, enable stale branches and doc drift, both due a few minutes out. Set the brief to fire right after them.
3. `systemctl suspend` across both slots. On resume, each job fires exactly one catch-up, and the tray shows the next run.
4. The upkeep runs file deduped triage cards and edit nothing. A mandate override that sets `worktree-write` to `auto` doesn't change that.
5. The brief lands in the Brief tab with run, approval, upkeep and catalog sections. Export it to an artifact in one project.
6. Continue a done Claude run in chat (it forks), and a done HTTP-brand run (it seeds). While the chat is bound, Familiar queues on the writer lease.
7. Quit with a run active and try all three quit options.
8. Log out and back in. Kleron comes up hidden, and the schedules resume.

### Record
- Results, with anything off filed as triage cards.
- Fill in the §12 P2 rows and add *As built* notes to §5.4, §5.9 and §5.10 of [[spec-familiar]].
- macOS and Windows checks go to [[ws31-uptime-probe-runbook]] if no machine is at hand.

### Lifecycle / sign-off
`npm run lint && npm run typecheck` on the integration branch. Leave the card In Review for you to mark Done.
