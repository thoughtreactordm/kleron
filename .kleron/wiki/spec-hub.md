---
title: 'Spec: The Hub'
created: '2026-11-12T05:08:00.708Z'
updated: '2026-11-12T05:08:00.708Z'
---
# Spec: The Hub

**Status:** first-pass draft, 2026-11-12. Not reviewed. No workstream or cards cut.
**Source:** design walkthrough with Mikku (decisions below are his answers unless marked *proposed*).

## Summary

The Hub replaces the Welcome page as Kleron's home. From it you launch and watch **Spaces**, talk to a Hub chat that can act across them, and work with Familiar. Opening a space switches the single window into it; a Hub button returns you, and everything in the space you left keeps running.

A **Space** is anything you can open:

| Kind | What it is | Mode |
| --- | --- | --- |
| Project | One local folder | all |
| Workspace | Several local folders (WS19) | Advanced |
| Detached Space | A project or workspace whose processes and files live on an SSH host or in a devcontainer | Advanced |

"Detached" is a property of where a space runs, shown as a location label on the space, not a third data model.

## What exists today

- **Welcome** (`src/renderer/src/views/Welcome.vue`): New/Open buttons, Recent Workspaces, Recent (10 entries), and an embedded blank chat. No Familiar, no status.
- **Recents**: `recentProjects` / `recentWorkspaces` in the app store (`src/main/store/schema.ts`), shape `{ path, name, lastOpened }`, capped at 10, written through generic `storeGet`/`storeSet`.
- **One space at a time**: a single window and a module-level `workspace` in `src/main/services/projectState.ts`. `project:setPath` (`src/main/ipc/projectHandlers.ts`) closes the outgoing chat DB, stops dev servers, releases claims and restarts the watchers. The renderer does not reload.
- **Already global**: `AgentSessionService` (no window references), the Familiar host and store (`src/main/familiar/`, per-project accesses), tray, and the WS34 notifications service.
- **Per-root tool binding**: `toolRoot(ctx)`, `kanbanFor`, `wikiFor`, `workstreamsFor`, `artifactsFor` in `src/main/kleron-tools/core.ts`, built for Familiar. This is the seam cross-space tools reuse.
- **Standalone chat**: the Welcome chat uses a scratch `chat.db` keyed `<welcome-scratch>`; its conversations are adopted into a project when one opens.
- **Cross-space tools**: `kleron_open_project`, `kleron_create_project`, `kleron_workspace_info`, `kleron_familiar_handoff`, `kleron_familiar_result`.
- **Remote execution**: none in code. [[spec-agent-sandboxing]] (draft) proposes a `resolveSpawnTarget` seam for containers and SSH. [[spec-kleron-remote]] (draft) is the phone client and is unrelated.

## Decisions

| # | Decision |
| --- | --- |
| H1 | The Hub is the home surface of the single window. One space is visible at a time; a Hub button in the header returns home. No project tabs, no window per space. |
| H2 | Leaving a space keeps everything live: agent turns, terminals, dev servers and preview, watchers. A space ends only on an explicit Suspend or Close. |
| H3 | The umbrella term is **Space**. The manager is titled Spaces. |
| H4 | The manager is a persistent registry, not a recents list. No cap. Entries stay until removed. |
| H5 | Open spaces are elevated as **cards** with live status. Spaces with nothing running drop to a compact **Inactive** list. |
| H6 | Layout: three columns (Spaces rail, Hub chat, right column). Both side columns can collapse to a strip: spaces become letter tiles with a status dot, the right column becomes Vivi's glyph with a badge. |
| H7 | Right column: a cross-space **Needs you** inbox on top, Vivi's feed below. Selecting a space card swaps the column to a **peek** of that space (agents and current step, pending approval, dev servers, board counts; Open, Suspend, Close). |
| H8 | The Hub chat is the existing chat given cross-space tools, with any brand or model. Familiar sits beside it unchanged. This is a UI concern, not a new orchestrator. |
| H9 | Hub chat reads across spaces inline and may make small PM writes (cut a card). Work that edits code or runs commands is **dispatched** as a new chat inside the target space, labelled as started from the Hub, with the result reported back. |
| H10 | Detached Spaces are execution-first: the UI stays local and processes spawn in the target. A remote Kleron node is a later phase behind the same Space abstraction. |
| H11 | First-pass targets: **SSH host** and **devcontainer**. Running-container exec and microVMs are out. |
| H12 | Explorer, Editor, Git, Wiki and Kanban reach a Detached Space's files **through the target**, via a provider seam. No mount requirement. |
| H13 | On disconnect (sleep, quit, network drop) remote processes stop. On reconnect, turns are marked interrupted and sessions resume as after a local restart. |
| H14 | The Hub ships in every experience mode with several live spaces and cross-space tools. Only Workspaces and Detached Spaces are Advanced. |

## Layout

Chosen from five mockups (artifacts `hub-layout-a-three-columns` through `hub-layout-e-needs-you`; sources in `docs/plans/hub-layouts/`): A's structure, B's collapsing, D's peek and E's inbox.

- **Spaces rail** (about 300px): a New split-button (New project, Open folder, Open workspace, Add Detached Space), Active cards, then Inactive with a filter.
- **Card**, three lines at most: name with status dot; location and branch (`Local`, `SSH homelab.local`, `Devcontainer`); what is running, with a "needs you" marker. The card that needs you gets a faint amber border tint. No left stripes.
- **Hub chat**: standalone chats live in a dropdown in the chat header.
- **Right column**: Needs you, then Vivi, with "Tell Vivi…" pinned at the bottom.

Build it from Nuxt UI primitives and existing chat and Familiar components. The embedded `<Chat>` and the Familiar feed components are reused, not forked.

## Space registry

Replaces `recentProjects` and `recentWorkspaces` (migrated in on first run).

```ts
interface SpaceEntry {
  id: string                    // stable, survives rename and move
  kind: 'project' | 'workspace'
  name: string
  location:
    | { type: 'local'; path: string }            // folder or workspace file
    | { type: 'ssh'; host: string; path: string }
    | { type: 'devcontainer'; path: string }     // local folder holding devcontainer.json
  pinned: boolean
  lastOpened: string
}
```

Runtime state is derived, never stored: `live` (loaded in main; shown as a card), `inactive` (closed; shown in the list), `unreachable` (detached target not answering). A live space reports `running`, `idle` or `needs-you`.

## Phases

**P1: Surface and registry.** The Hub view replaces `/welcome`. Registry, migration, cards and list, collapse behaviour, Vivi in the right column. Runs on today's one-space runtime, so only the current space can be live. Shippable alone.

**P2: Live spaces.** Main-process state becomes per space: `projectState.ts` holds a map of space contexts plus a "visible" pointer; each live space keeps its chat DB, watchers, dev servers and claims. `project:setPath` becomes show/hide rather than teardown. Suspend and Close are added. Native views (Preview, Artifacts) hide when their space is not visible. The peek ships here.

**P3: Cross-space tools and inbox.** Hub-only MCP tools, modelled on `kleron_familiar_handoff`/`_result`: list spaces and status, read a named space's board and wiki (existing tools gain an optional space argument resolved through `toolRoot`), dispatch a chat into a space, read its result. The Needs-you inbox aggregates permission prompts, `ask_user`, Familiar approvals and unreachable notices from every live space, fed by the same events as the WS34 `attention` notification.

**P4: Detached Spaces.** SSH first, then devcontainer. Builds on [[spec-agent-sandboxing]]'s `resolveSpawnTarget` for agents and terminals, and adds a file/git/watch/search provider that runs through the same channel. MCP reachability via `ssh -R`; dev-server preview via a forwarded port.

## Conflicts with existing drafts

- **Sandboxing S2 (same-path mounts)** is superseded for Detached Spaces by H12.
- **Sandboxing S3 (attach only)** holds for SSH. Devcontainer is the one case where Kleron starts the target (`devcontainer up`).
- **Sandboxing S6 (Familiar stays local)** means Familiar cannot act inside a Detached Space in the first pass. See open question 4.

## Non-goals

- Team or multi-user features, cloud hosting, a relay service.
- Building images, compose files, or a container lifecycle UI.
- A remote Kleron node (deferred, H10).
- Project tabs or one window per space (H1).

## Open questions

1. **Renderer state for a backgrounded space.** Keep its Dockview and stores mounted (instant return, more memory) or tear down and rehydrate from main (simpler, slower return)? *Proposed:* rehydrate, since main already owns sessions and terminals.
2. **Hub chat storage.** The scratch DB becomes the Hub's own chat DB. *Proposed:* stop auto-adopting conversations into a space on open, and offer an explicit "Move to space" instead.
3. **Dispatch approval.** Does a Hub-chat dispatch into a space need user approval each time, per space, or never?
4. **Familiar and Detached Spaces.** Blocked by S6 until the gate works on a target, or allowed for SSH hosts earlier?
5. **Where a Detached Space's chat DB lives.** *Proposed:* local, under `userData`, keyed by space id. `.kleron/` stays in the remote folder so it remains git-tracked.
6. **Resource limits.** Is there a cap or an idle auto-suspend for live spaces, and does Lite get a lower one?
7. **Cross-instance claims.** A second Kleron instance currently locks one project; with many live spaces the first instance holds many claims. Is that the wanted behaviour?
8. **Idle but open.** A space that is open with nothing running is a card under H5 ("open"). Confirm it should not fall to Inactive until closed.
9. **Release target and workstream number.**
