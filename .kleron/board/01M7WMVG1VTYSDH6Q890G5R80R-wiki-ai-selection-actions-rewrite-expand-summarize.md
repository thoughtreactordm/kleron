---
taskId: 01M7WMVG1VTYSDH6Q890G5R80R
title: 'Wiki AI selection actions: Rewrite, Expand, Summarize, Continue'
status: backlog
priority: low
labels:
  - p2
workstream: WS36
workstreamId: WS36-11
order: 11
created: '2026-11-20T14:13:04.697Z'
updated: '2026-11-20T14:13:04.697Z'
---
Spec: [[spec-wiki-absorbs-prose]] (P2.11).

- Bring `useProseAi`, `proseAi.ts`, `ProseAiMenu` and `ProseAiSuggestion` to the Wiki editor. They run through `kleron_delegate` and show an accept/reject suggestion.
- Wire it into CodeMirror first. Keep the action and suggestion layer editor-agnostic for WS36-13.
- Selection → chat and Pin to Chat stay available.
