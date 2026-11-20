---
taskId: 01M7WMVA9VYBYZPV43Q8Z45CW5
title: Wiki autosave and disk-change/delete alerts
status: backlog
priority: medium
labels:
  - p2
workstream: WS36
workstreamId: WS36-9
order: 9
created: '2026-11-20T14:12:58.809Z'
updated: '2026-11-20T14:12:58.809Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P2.9, D2).

- Add debounced autosave to the Wiki editor, with a setting. Bring over `useProseFiles` save semantics: write only on real edits.
- When the open doc changes or disappears on disk (agent edits, git checkout), show `ProseDiskAlert`-style prompts: reload, keep mine, or recreate.
- Keep this editor-agnostic so it carries over to the WYSIWYG editor (WS36-13).
