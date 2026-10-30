---
taskId: 01M66WNVCMVXE97YNE9Y4V1J85
title: >-
  P2.8 acceptance: the rename holds, chains land by branch, fewer approvals, and
  the feed reads cleanly
status: todo
priority: medium
labels:
  - familiar
  - verification
  - p2.8
workstream: WS31
workstreamId: WS31-72
dependsOn:
  - 01M66WHQ3DV7S84B04WV4CQ3K3
  - 01M66WJ54NADD7875KZ6BQHXD1
  - 01M66WJF8J3SPSK6NN0ZKRVQNM
  - 01M66WJPFY52Y5PE1TN0CNK2VF
  - 01M66WK2B4QH9QYEZY1FJSVHK9
  - 01M66WMHA2HFK7SK01QRZEE148
  - 01M66WMVBS1FMBREEW8Q4KH7F3
  - 01M66WN8SZECZVH93CYXJSF9Y7
  - 01M66WNHNTXQ6Z827EJAC1BPPE
effort: medium
order: 36
created: '2026-10-30T17:10:48.977Z'
updated: '2026-10-30T17:10:48.977Z'
---
Human verification for P2.8 (label `verification`, so a chain stops here). Run it in the real app from the main checkout after the P2.8 landing is merged. The P2.7 acceptance (WS31-62) should pass first or alongside.

## Scenario
1. **Rename.** Open an install that had mandates before P2.8. The panel shows Project access and Directives; nothing says "mandate". Existing runs, chains, notes and spend are intact.
2. **Chains.** Assign a small fixture workstream, let it land. The feed, Runs tab, brief and PR show the landing's branch and no episode number. The cap message says "per landing". The Assign form has no run window.
3. **Restart.** Quit Kleron mid-step once with uncommitted changes (the chain parks with both retry actions) and once between commits (it retries on its own).
4. **Filing.** Hand a kanban card to Familiar from the board with no directive named: it can file into a broader workstream-owner directive. A chat agent's hand-off asking for that directive is capped.
5. **Approvals.** A request that looks up several Nuxt UI components raises no approvals. Trust a server at `all` and its other tools stop asking.
6. **References.** An answer naming a file, a wiki doc, a card, an artifact and a delegate job shows clickable icon chips. The run detail summary renders markdown.
7. **Brief.** Generate a brief: prose on top, Details below, a date on both ends when it spans days.
8. **Polish.** Working dots visible in both color modes, spinners spin, chain icon inline, Details typography consistent.

## Done when
Every step passes, or failures are filed as triage cards labelled `p2.8`.
