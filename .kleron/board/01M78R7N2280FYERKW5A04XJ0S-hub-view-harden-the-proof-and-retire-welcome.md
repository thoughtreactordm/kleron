---
taskId: 01M78R7N2280FYERKW5A04XJ0S
title: 'Hub view: harden the proof and retire /welcome'
status: in-review
priority: high
labels:
  - p1
workstream: WS35
workstreamId: WS35-2
order: 1
created: '2026-11-12T20:47:20.129Z'
updated: '2026-11-14T05:05:52.589Z'
---
Spec: [[spec-hub]] (H1, H2, H6, H8, Layout, Hub proof, open question 2).

The Hub proof (`7b23060a` plus the uncommitted follow-up) already renders `views/Hub.vue` from `App.vue`: masthead, mode gate, embedded chat, Needs you, the Familiar column, the backdrop, and the Hub ↔ space camera transition. This card turns that proof into the shipped Hub shell. The side columns are separate cards (Spaces column, right column).

## Scope
- **Land the follow-up.** Commit the in-progress Hub work: menu gating in the Hub (`inSpace`, `isHubLeaf` in `TopMenu.vue`: no project-only items, panel toggles, tab cycling or editor commands, and menus left empty drop out), Settings opening as the slideover while at the Hub (`openSettingsAt`, the layout store's Open Settings action), `openFamiliar` staying in the Hub, and `hubState.ts` holding `atHub`.
- **Retire Welcome.** Delete the `/welcome` route and the catch-all redirect (`src/renderer/router.ts`), the `router.push('/welcome')` calls (`App.vue:383`, `:546`), `Welcome.vue` and its dead helpers. Every entry point that landed on Welcome lands on the Hub. If the router has nothing left to route, say so in the PR rather than leaving a dead router.
- **Hub chat stays on the Hub's DB.** Today the embedded `<Chat>` follows the open project: `requireProject()` in `src/main/ipc/chatDbHandlers.ts` falls back to the scratch key only when there is no project, so with a space open the Hub chat reads and writes that project's chats. Pin the Hub chat to the scratch DB (which becomes the Hub's own) whether or not a space is open.
  - The space's ChatPanel stays mounted behind the Hub, so check the focused-projection trap: use the `*For(convId)` accessors, and switching Hub ↔ space must not move either chat's current conversation.
  - Standalone chats stay in the chat sidebar (`<Chat show-sidebar />`), not a header dropdown.
- **Open question 2** (adopting conversations into a project on open): confirm with the project owner before you change it. If it isn't confirmed, keep today's adoption.
- **The space stays mounted.** The proof keeps the grid mounted behind the Hub (invisible, `inert`, scaled to 0.97) and never calls `project:setPath` going home. Keep that. Opening a *different* space from the Hub is still a normal project switch in P1.
- **Transition and native views.** Keep the camera transition and `spaceVeiled` (native views take a still frame or hide while at the Hub or switching). Check reduced motion end to end: no scale, opacity only.
- Keep the WS24 unset-mode gate and onboarding working. Until a mode is picked, only this chat works.
- Nuxt UI primitives only; the columns sit on `surface.canvas` ([[spec-spaced-panels]]).

## Done when
- The Hub opens on a cold start with no project, the chat works, and onboarding still gates.
- With a space open, the Hub chat shows only Hub chats, and the space's chat is unchanged on return.
- Going from a project to the Hub and back keeps its agents, terminals, dev servers and layout, with no Dockview relayout.
- Welcome.vue is deleted. Lint and typecheck pass.
