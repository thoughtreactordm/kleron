---
taskId: 01M7WMV0ZDRGNTA1QFBTFYRW6V
title: 'Wiki Pinned section: non-linked folders outside the vault'
status: backlog
priority: medium
labels:
  - p1
workstream: WS36
workstreamId: WS36-6
dependsOn:
  - 01M7WMTG6NMDK846KTWCK56DYV
order: 6
created: '2026-11-20T14:12:49.259Z'
updated: '2026-11-20T14:12:49.259Z'
---
Spec: [[spec-wiki-absorbs-prose]] (D1).

- Add a **Pinned** section to the navigator for folders outside `.kleron/wiki`, persisted as `wiki.json` pins. Migrated Prose pins land here (WS36-1).
- Pinned docs open and edit in the Wiki panel but are **non-linked**. That means:
  - `[[...]]` renders as plain text, not resolved links
  - no backlinks rail
  - no presence in the wiki index, search scoring for links, or the `kleron_wiki_*` tools
- Show a quiet indicator that a doc is outside the vault, and offer **Move to Wiki** (shared with WS36-14).
- File actions from WS36-5 apply here too, where they make sense.
- Pin entry points: a `+` on the section header, and the Explorer's "Pin to Wiki" (WS36-14).

Open question in the spec: multi-root pins or PM-root only (default is multi-root).

**Depends on:** WS36-2.
