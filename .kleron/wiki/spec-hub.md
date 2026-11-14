---
title: 'Spec: The Hub'
created: '2026-11-12T05:08:00.708Z'
updated: '2026-11-12T20:24:52.929Z'
---
# Spec: The Hub

**Status:** first-pass draft, 2026-11-12. Navigation section added the same day. Workstream **WS35**, target 0.28.0. P1 cards cut (8 cards, label `p1`, one of them a spike); P2 to P4 are cut after P1 lands and the WS35 spike reports. 2026-11-13: P1 cards rescoped against the strip and Hub proofs (see Hub proof).
**Source:** design walkthrough with Mikku (decisions below are his answers unless marked *proposed*).

## Summary

The Hub replaces the Welcome page as Kleron's home. From it you launch and watch **Spaces**, talk to a Hub chat that can act across them, and work with Familiar. Opening a space switches the single window into it. The header logo opens a thin Spaces strip, and the strip's Hub button takes you back. Everything in the space you left keeps running.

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
- **Header logo**: `Logo.vue` in `TopMenu.vue` was decorative (a plain `<span>`): beside the collapsed menu on Windows/Linux, beside the traffic lights on macOS. The strip proof made it `HubLogoButton`.
- **Remote execution**: none in code. [[spec-agent-sandboxing]] (draft) proposes a `resolveSpawnTarget` seam for containers and SSH. [[spec-kleron-remote]] (draft) is the phone client and is unrelated.

## Decisions

| # | Decision |
| --- | --- |
| H1 | The Hub is the home surface of the single window. One space is visible at a time. No project tabs, no window per space. The way home is the logo and the Spaces strip (H15). |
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
| H15 | **The Kleron logo is the Hub button, and it peeks before it jumps.** In a space, clicking the logo opens the Spaces strip (Layout B's collapsed rail); clicking it again closes the strip. The strip's Hub button routes to the Hub. Switching a whole space is jarring, so the first click only shows you the other spaces. |
| H16 | **The strip is a peek, not a project manager.** It shows the Hub button, the live spaces and the pinned spaces. Creating, managing and browsing the other inactive spaces stay in the Hub. |
| H17 | **Hovering a tile previews the space; clicking it switches.** The logo click is the look-before-you-jump step, so a tile click goes straight to the space. |
| H18 | **The strip lives on the left edge only**, on a transparent canvas background, so it reads as sitting outside whatever panel or closed edge group is next to it. |
| H19 | **Strip order: pins are fixed, the rest sort by how long they have waited.** Pinned spaces keep fixed slots at the top. The other live spaces sort by their oldest unresolved notification, longest-waiting first. Spaces with no pending notification fall to the bottom. |
| H20 | **On macOS the logo leads and the traffic lights follow.** `trafficLightPosition` moves the lights to the right of the logo, so the logo keeps the corner at 26px and the strip hangs straight under it, the same as on Windows and Linux, windowed or full screen. macOS also gets a native **Spaces** menu after Go. (Concept B of the `docs/plans/hub-mac/` mockups; chosen 2026-11-13.) |

## Navigation: the logo and the Spaces strip

**Logo.** It becomes a button: tooltip "Spaces", a hover state, `aria-expanded` bound to the strip. Clicking it toggles the strip; Esc closes the strip while focus is inside it. It is the first thing in the header on every platform, centred at 26px over the strip. On macOS that means the traffic lights move to its right (H20).

**Strip contents**, top to bottom, about 56px wide:

1. **Hub** button (routes to the Hub).
2. **Pinned** spaces, in fixed slots set by the user's pin order. A live pinned space shows its status dot; a pinned space that is not live is dimmed with no dot. Pins never move on their own, even when they have notifications.
3. A small gap, then the **other live spaces**, sorted by H19:
   - spaces with pending notifications first, ordered by the time of their oldest unresolved one, so the space that has waited longest is on top;
   - then spaces with nothing pending. *Proposed:* these keep the order they were opened in, so they don't shuffle.

   Each tile shows the space's mark (below) and a status dot (`running`, `idle`, `needs-you`). The visible space's tile is marked as current wherever it sits.

**Tile mark.** The project's own app icon when its folder has one, found by checking a fixed list of conventional locations (Electron/Tauri app icons, then web `public/` icons and favicons, then repo logos; svg before raster, `.ico` last; capped at 512 KB) through a main-process lookup that reads only those names. Otherwise an uppercase two-letter monogram: the initials of the first two words (`kleron-site` → KS) or the first two letters of a one-word name (`oscine` → OS). Detached Spaces use the monogram until the lookup runs through their provider (P4). Pinned spaces that are not open show their icon dimmed and desaturated. *Later:* a user-chosen icon per space, ranked between the project icon and the monogram.

Nothing else. No New button, no list of unpinned inactive spaces, no cards (H16).

**A notification** here is an unresolved attention item, the same set the Needs-you inbox shows (permission prompts, `ask_user`, Familiar approvals, unreachable notices). It counts until it is resolved, not when it is seen. Visiting a space doesn't clear it.

**No reordering under the pointer.** *Proposed:* while the pointer is over the strip or a tile has focus, the order is frozen and changes apply when the pointer leaves, so a tile never moves just as you click it.

**Tiles** (H17):

- **Hover** (or keyboard focus) opens a peek popover after a short delay. For a live space it shows H7's peek: agents and current step, pending approval, dev servers, board counts, and a Suspend action. For a pinned space that is not live it shows the location, branch and when it was last opened. The popover stays open while the pointer moves into it, so its actions can be clicked. It reuses the Hub's peek component.
- **Click** switches to that space. On a pinned space that is not live, the click opens it, so it becomes live.

**One strip, both surfaces.** The Hub's collapsed Spaces column is this same strip, at the same position and in the same order. Going from a space to the Hub, or back, the strip stays put and only the area to its right changes. That continuity is the point: it is what makes the jump feel less abrupt. In the Hub the logo toggles the Spaces column between full and the strip.

**Placement and surface** (H18). The strip is a shell column on the window's left edge, outside Dockview, and opening it narrows the grid by its width. Its background is transparent, so the app canvas (`surface.canvas` from [[spec-spaced-panels]]) shows through and it does not look like part of the Explorer edge rail or whatever panel sits beside it. It has no border or divider of its own. Pushing the grid instead of overlaying it also keeps it clear of native views: Preview and Artifacts are WebContentsViews painted above the DOM.

**Attention on the logo.** With the strip closed, when another live space needs you, the logo signals it with motion rather than hue, so it reads under any theme, Noctalia palette or custom token set: every 8 seconds the mark nudges (a quick scale bump to 1.18x, the main beat); at the nudge's apex it glows briefly in its own colour and sends out two faint hexagon-outline bursts (about 30% opacity, 200ms apart) that grow to 1.8x and fade; and a sheen in the highest-contrast text colour sweeps across it, clipped to the mark. The bursts are the one part drawn outside the mark; they are transient and pass over whatever sits below the header for under a second. Between sweeps the mark is untouched (a cut-out core was tried and read as a broken logo). Under reduced motion there is no sweep, and the inner hexagon takes the highest-contrast text colour instead. A new item restarts the cycle. A persistent dot was tried and dropped (it clipped over the edge group beside the logo); the logo is otherwise one colour at rest, on hover and on click. With the strip open, the tile dots carry it. The source is the same event as the WS34 `attention` notification. The visible space's own prompts do not light the logo, because they are already on screen.

**Spaces menu.** A top-level **Spaces** menu leads the menu bar on Windows and Linux, before File and beside the logo: the slot macOS gives the app menu, and Spaces is app-level (across projects) where File and the rest act on the open project. On the macOS native bar it goes after Go instead, since custom menus there sit between View and Window. Its trigger carries a number badge (inverted neutral, so it reads under any theme) counting the other live spaces that need you. Items: Go to Hub, Show/Hide Spaces Strip; then **Needs you** (longest-waiting first), **Open** (the other live spaces, current one checked) and **Pinned** (pinned spaces that are not open). Picking a space switches to it, or opens it. In the collapsed menu (narrow widths) the count goes in the label, `Spaces (2)`. On macOS it is a native menu built in main from the registry and the attention feed and rebuilt when either changes; a native menu can't carry a badge, so the count goes in the title, `Spaces (2)` (H20).

**State.** Whether the strip is open is remembered across space switches and restarts. *Proposed:* closed by default, stored as a settings key (`hub.stripOpen`), `tier: 'ungated'` since the Hub ships in every mode (H14).

**Keyboard and palette** (standing policy): Go to Hub, Toggle Spaces strip, Switch to space… (lists live and pinned spaces), and Back to last space, which also toggles Hub ↔ last space. Bindings are chosen against the shortcut audit.

## Layout

Chosen from five mockups (artifacts `hub-layout-a-three-columns` through `hub-layout-e-needs-you`; sources in `docs/plans/hub-layouts/`): A's structure, B's collapsing, D's peek and E's inbox. B's collapsed rail is also the in-space Spaces strip (H15).

- **Spaces rail** (about 300px): a New split-button (New project, Open folder, Open workspace, Add Detached Space), Active cards, then Inactive with a filter. Collapsed, it is the Spaces strip.
- **Card**, three lines at most: name with status dot; location and branch (`Local`, `SSH homelab.local`, `Devcontainer`); what is running, with a "needs you" marker. The card that needs you gets a faint amber border tint. No left stripes.
- **Hub chat**: standalone chats live in the chat's own sidebar (`<Chat show-sidebar />`), as on the Welcome page. A header dropdown was the first plan; the sidebar stays for now. The Hub chat always uses the Hub's own chat DB, even while a space is open behind it.
- **Right column**: Needs you, then Vivi, with "Tell Vivi…" pinned at the bottom. Vivi's inbox runs in a compact layout (small face, slim gutter); its other tabs open in a slideover. When Familiar is off or couldn't start, the column keeps its place and shows an empty state with Open Settings, rather than hiding.

## Hub proof

Built on mock spaces in `767faf29` (strip) and `7b23060a` (Hub page) to settle the UI before P1. P1 cards were rescoped on 2026-11-13 to finish this proof rather than build from scratch. What it settled:

- **One left slot.** `App.vue` holds the Spaces column (in the Hub) or the strip (in either surface) in a single left slot. The column folds into the strip in place; only the area to its right switches between the Hub and the grid.
- **The space stays mounted.** The grid (`PanelHost`) is kept mounted behind the Hub, invisible and `inert`. Going home never calls `project:setPath`, and the grid's size never changes on a switch, so Dockview doesn't relayout. The Hub view mounts only while home, so its chat never runs beside the space's. This is the P1 answer to open question 1 for the current space; the spike covers several spaces.
- **Camera transition.** Entering a space, the Hub grows past (1.03) and fades while the grid rises from 0.97; coming home reverses it. Under reduced motion it is opacity only.
- **Native views** take a still frame during a switch and stay hidden while the Hub is up (`spaceVeiled`).
- **Brand ground.** The Welcome and wizard watermarks are the ground under everything (`HubBackdrop`), present in the Hub and receding in a space. The Hub's masthead has the logo, wordmark, greeting and live / needs-you badges; its logo sweeps its sheen once per arrival (`Logo` `sheenOnce`).
- **Menus in the Hub** offer only what works there: project-only items, panel toggles, tab cycling and editor commands drop out, and Settings opens as the slideover.
- **Peek** is a hover `UPopover` joined to its tile as a tab (`useTabJoin`), not a free-floating popover.
- **Strip order** is one function (`orderStrip`) that already implements H19. With one live space in P1 it behaves like opened order.

Build it from Nuxt UI primitives and existing chat and Familiar components. The embedded `<Chat>` and the Familiar feed components are reused, not forked. The strip's tiles use `UButton` and `UChip` for the dot, and the peek uses `UPopover` in hover mode (`mode="hover"` with open and close delays).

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
  pinOrder?: number             // fixed strip slot when pinned (H19)
  lastOpened: string
}
```

Runtime state is derived, never stored: `live` (loaded in main; shown as a card), `inactive` (closed; shown in the list), `unreachable` (detached target not answering). A live space reports `running`, `idle` or `needs-you`, plus the time of its oldest unresolved attention item, which drives the strip order (H19). `pinned` also decides which inactive spaces appear in the strip (H16).

## Phases

**P1: Surface and registry.** The Hub view replaces `/welcome`. Registry, migration, cards and list, collapse behaviour, Vivi in the right column. The logo becomes the toggle and the Spaces strip ships with its Hub button, the current space's tile and pinned tiles in their fixed slots (click opens; the hover preview shows location and last opened). Runs on today's one-space runtime, so only the current space can be live. The current space stays mounted behind the Hub. The Spaces menu, palette commands and settings keys ship here too, as does Back to <space> from the Hub (one live space). The logo's attention animation and the H19 sort are built but stay dormant until P3's feed. Shippable alone.

**P2: Live spaces.** Main-process state becomes per space: `projectState.ts` holds a map of space contexts plus a "visible" pointer; each live space keeps its chat DB, watchers, dev servers and claims. `project:setPath` becomes show/hide rather than teardown. Suspend and Close are added. Native views (Preview, Artifacts) hide when their space is not visible. The peek ships here, in both the Hub's right column and the strip's hover popover, along with multiple live tiles and Back to last space.

**P3: Cross-space tools and inbox.** Hub-only MCP tools, modelled on `kleron_familiar_handoff`/`_result`: list spaces and status, read a named space's board and wiki (existing tools gain an optional space argument resolved through `toolRoot`), dispatch a chat into a space, read its result. The Needs-you inbox aggregates permission prompts, `ask_user`, Familiar approvals and unreachable notices from every live space, fed by the same events as the WS34 `attention` notification. The logo's attention signal, the `needs-you` tile dot and the H19 sort come alive here, on the same feed (the code already exists from the proof). Until then unpinned live tiles fall back to the order they were opened in.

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
- A project manager inside a space (H16).

## Open questions

1. **Renderer state for a backgrounded space.** Keep its Dockview and stores mounted (instant return, more memory) or tear down and rehydrate from main (simpler, slower return)? The proof keeps the current space mounted behind the Hub (see Hub proof), so P1 ships that; the WS35 spike decides the case with several spaces.
2. **Hub chat storage.** *Resolved (WS35-2):* the scratch DB is the Hub's own chat DB, whether or not a space is open. Conversations are no longer adopted into a space when it opens; an explicit "Move to space" comes later. Hub chats pin no project cwd and never cut a worktree.
3. **Dispatch approval.** Does a Hub-chat dispatch into a space need user approval each time, per space, or never?
4. **Familiar and Detached Spaces.** Blocked by S6 until the gate works on a target, or allowed for SSH hosts earlier?
5. **Where a Detached Space's chat DB lives.** *Proposed:* local, under `userData`, keyed by space id. `.kleron/` stays in the remote folder so it remains git-tracked.
6. **Resource limits.** Is there a cap or an idle auto-suspend for live spaces, and does Lite get a lower one?
7. **Cross-instance claims.** A second Kleron instance currently locks one project; with many live spaces the first instance holds many claims. Is that the wanted behaviour?
8. **Idle but open.** A space that is open with nothing running is a card under H5 ("open"). Confirm it should not fall to Inactive until closed.
9. **Release target and workstream number.**
10. ~~**macOS navigation.**~~ Resolved 2026-11-13 as H20. The traffic lights pushed the logo about 72px past the strip it opens. Three corner concepts were mocked up (artifacts `macos-spaces-strip-00-the-problem` and A to C; sources and generator in `docs/plans/hub-mac/`); B was chosen. Still to verify on a Mac: where the lights reappear during the full-screen reveal (pointer at the top edge), and whether `env(titlebar-area-x)` follows a moved `trafficLightPosition`.
