---
taskId: 01M66WRPJ8SH7C6WWTKXFXVY8Y
title: >-
  P3 acceptance: a recurring request, a CI failure, a board trigger, a push to
  the phone, and a Kiro reply
status: todo
priority: medium
labels:
  - familiar
  - verification
  - p3
workstream: WS31
workstreamId: WS31-84
dependsOn:
  - 01M66WP4JEV2Q7ACMX73T8Y474
  - 01M66WPDVMFDW561RZQ0NJ271Z
  - 01M66WPNPK1685QA1N1S9C9Z5Z
  - 01M66WPYQBWHT04VZ3YDZX5VF6
  - 01M66WQ7167QV1BAXJ9ZGXNG98
  - 01M66WQC0PT0F9TF9JXDMP9791
  - 01M66WQGN5ZBXK9S8YKJT5RA14
  - 01M66WQPQMCTHEJR0CP0ZFA8ZX
  - 01M66WQZKR5BNMGDNC30Y9RT3Y
  - 01M66WR4SH9MBPB4JFXKADCMTC
  - 01M66WRBFK1Z0PY8RZ9KEYPTXY
effort: medium
order: 48
created: '2026-10-30T17:12:22.339Z'
updated: '2026-10-30T17:12:22.339Z'
---
Human verification for P3 ([[spec-familiar-p3]]). Run in the real app from the main checkout.

## Scenario
1. **Brief as a request.** The morning brief arrives pinned; a reply gets answered in the thread.
2. **Recurring.** "Every weekday at 9: summarize open PRs" → proposal → Approve → it fires and opens a request. It shows in the Schedules list with the right next fire time; Pause skips the next slot.
3. **Deferred.** "Tonight at 11, run doc drift" fires at 23:00 with no approval.
4. **From chat.** A chat agent schedules a weekly re-run; it arrives as a proposal.
5. **CI.** A failing check on a Familiar PR opens one filed request with the log tail behind Details.
6. **Board.** Labelling a card with a directive's trigger label opens a request under that directive.
7. **GitHub inbound and releases.** A new issue opens a triage request; a new tag opens a release-notes artifact request.
8. **Push.** An approval and a finished request reach a phone through ntfy with titles only.
9. **Brands.** A request answered on Kiro, on Cursor and on an HTTP model each accept a reply.
10. **Regression.** P2.8 acceptance (WS31-72) still passes.

## Done when
Every step passes, or failures are filed as triage cards labelled `p3`.
