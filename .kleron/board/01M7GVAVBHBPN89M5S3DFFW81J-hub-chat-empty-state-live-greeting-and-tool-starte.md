---
taskId: 01M7GVAVBHBPN89M5S3DFFW81J
title: 'Hub chat empty state: live greeting and tool starters'
status: in-review
priority: medium
labels:
  - p3
workstream: WS35
workstreamId: WS35-26
dependsOn:
  - 01M7GVACD4W442RGJT5DBEMNMQ
  - 01M7GVAHDS4B16EC9GXANP0AAZ
order: 28
created: '2026-11-16T00:15:26.063Z'
updated: '2026-11-16T02:02:26.593Z'
---
P3-f in [[spec-hub]] (H37). Replaces the static "What would you like to do today?" block and the hardcoded `welcomeSuggestions` in `Chat.vue` (embedded branch).

**Greeting:** tied to the moment: time of day, spaces restored at launch (H26), and how many items need you.

**Starters:** built from the registry and the attention feed, each leading into a Hub tool:
- "Catch me up on {most recent space}" (`kleron_spaces_list` plus board and wiki reads);
- "What's blocking {needs-you space}?";
- "Summarise every board";
- "Send a task to {space}" (dispatch).

**Fallbacks**
- With no mode picked, offer help choosing one (matches the mode alert's "ask the chat below").
- With no spaces, offer to set up the first project.
- When everything is quiet, rotate through a small pool.

The starters are questions; they don't repeat the Spaces column or the inbox as navigation. The composer now stays at the bottom (2026-11-15), so lay out the empty state for that.

The greeting half can start before its dependencies land; the starters need the tools.
