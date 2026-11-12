---
taskId: 01M78R7N2280FYERKW5A04XJ0S
title: Hub view replaces /welcome
status: todo
priority: high
labels:
  - p1
workstream: WS35
workstreamId: WS35-2
order: 63
created: '2026-11-12T20:47:20.129Z'
updated: '2026-11-12T20:47:20.129Z'
---
Spec: [[spec-hub]] (H1, H6, H8, Layout, open question 2).

Replace `src/renderer/src/views/Welcome.vue` with a Hub view: a three-column shell (Spaces column, Hub chat, right column). This card builds the shell and the centre chat. The side columns are separate cards (Spaces column and right column).

## Scope
- The `/welcome` route becomes the Hub, renaming the route if that stays clean. Every current entry point that lands on Welcome lands on the Hub.
- The centre column embeds the existing `<Chat>` (not forked) on the scratch chat DB, which becomes the Hub's own chat DB. Standalone chats go in a dropdown in the chat header.
- **Open question 2 (adopting conversations into a project on open):** confirm with Mikku before you change that behaviour. If it isn't confirmed, keep today's adoption.
- Keep the WS24 unset-mode gate and onboarding working. Until a mode is picked, only this chat works.
- Getting to the Hub from inside a space must not tear the space down: no `project:setPath` call, and main keeps the project. Returning remounts the space's layout from its persisted state. (Whether to keep it mounted instead is the WS35 spike's question. Don't solve it here.)
- Nuxt UI primitives only. The three columns sit on the `surface.canvas` token from [[spec-spaced-panels]].

## Done when
- The Hub opens on a cold start with no project, the chat works, and onboarding still gates.
- Going from a project to the Hub and back keeps its agents, terminals and dev servers running.
- Welcome.vue and its dead helpers are deleted. Lint and typecheck pass.
