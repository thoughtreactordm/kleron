---
taskId: 01M7WMVTWMWPC9P2THSFX7R66A
title: Re-route .md opens to Wiki/Editor and add Explorer Move to Wiki
status: backlog
priority: medium
labels:
  - p3
workstream: WS36
workstreamId: WS36-14
dependsOn:
  - 01M7WMV0ZDRGNTA1QFBTFYRW6V
order: 14
created: '2026-11-20T14:13:15.794Z'
updated: '2026-11-20T14:13:15.794Z'
---
Spec: [[spec-wiki-absorbs-prose]] (D6, D7).

- `useFileOpen`, chat plan parts, `ChatPermissionPrompt` and `useWikiPanel`'s fallback stop sending `.md` to Prose. Files inside the vault or a Wiki pin go to Wiki, and everything else goes to the Editor. Opens go through `resolvePosition`.
- Explorer: "Pin to Prose" becomes **Pin to Wiki**. Add **Move to Wiki** to the right-click menu, reusing `useProsePromote`'s image-moving logic, then delete `ProsePromoteModal`.

**Depends on:** WS36-6.
