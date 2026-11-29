---
title: 'Spec: The Hub'
created: '2026-11-12T05:08:00.708Z'
updated: '2026-11-16T12:00:00.000Z'
---
# Spec: The Hub

**Status:** first-pass draft, 2026-11-12. Navigation section added the same day. Workstream **WS35**, target 0.28.0. P1 cards cut (8 cards, label `p1`, one of them a spike); P2 to P4 are cut after P1 lands and the WS35 spike reports. 2026-11-13: P1 cards rescoped against the strip and Hub proofs (see Hub proof). 2026-11-14: the WS35-5 spike reported (see P2 findings). The P2 questions were settled as H21 to H29. The P2 cards are cut as WS35-9 to WS35-19. 2026-11-15: P3 settled as H30 to H37, cut as WS35-21 to WS35-26. 2026-11-16: Detached Spaces settled as H38 to H48 and split into P4 (SSH core) and P5 (devcontainer, Kiro and HTTP-agentic, Familiar). P4 opens with a spike (WS35-27); its other cards are cut from the spike's findings.
**Source:** design walkthrough with the project owner (decisions below are the owner's answers unless marked *proposed*).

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
| H7 | Right column: a cross-space **Needs you** inbox on top, Vivi's feed below. A space card's **peek** (agents and current step, pending approval, dev servers, board counts; Open, Suspend, Close) hangs off the card as a tab-joined hover popover, the same one as the strip's tiles; a click goes to the space. (Changed 2026-11-14 in WS35-17: the column swapping to the peek on click was tried and dropped.) |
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
| H21 | **Every live space keeps its renderer state, and a warm set keeps its grid.** Store state is kept per space for every live space. The visible space and the 2 most recently visible keep their grids mounted (`hub.warmSpaces`, default 3, Lite 2). An older grid is rebuilt from its stores when you go back to it. (Open question 1; decided 2026-11-14 from the WS35-5 findings.) |
| H22 | **A cold return is veiled, not janky.** A veil styled like the boot splash covers the rebuild: a blurred backdrop of the view being left, with a CSS-only mark animation that keeps moving while the main thread is busy. The camera transition starts only once the grid has settled. Opening a tile's hover peek starts the rebuild early, so most clicks find the grid ready, even if that evicts another warm grid. |
| H23 | **Language servers follow the visible space.** They serve only the documents in the visible space's open editors. A hidden space's servers are disposed after about 2 minutes hidden, so a quick Hub peek or space hop keeps them, and they reattach on return. Servers already start only when a file of their language is open. |
| H24 | **Suspend parks a space; Close ends it.** Both stop agents, terminals, dev servers, watchers and language servers, and release the claim. A suspended space keeps its tile in the strip, dimmed, for a one-click resume. A closed one drops to the Inactive list. |
| H25 | **Suspending or closing a busy space asks first.** One dialog lists what is running (agent turns, dev servers) and what is unsaved, with Save all. Confirming interrupts the turns and stops the processes. |
| H26 | **Live spaces come back after a relaunch, lazily.** Every space that was live when Kleron quit is live again, with its watchers, chat DB and claim. Only the visible space mounts its grid and starts language servers. Terminals and agent processes don't survive a quit; agent sessions resume as after a restart today. When `startup.reopenLastProject` is off, nothing comes back live: Kleron boots to the Hub, and pinned spaces show dimmed in the strip. |
| H27 | **No cap and no idle auto-suspend on live spaces.** They are the user's running work (H2). Kleron limits only its own cost, through the warm set (H21) and language servers (H23). Revisit after real use. (Open question 6.) |
| H28 | **One claim per live space.** It is taken on open and released on Suspend or Close, never on hide. The refusal names the holder (the packaged build or a dev build, with its pid). (Open question 7.) |
| H29 | **An idle space stays live until it is closed.** It shows as an idle card and tile. (Open question 8.) |
| H30 | **Hub-chat tools always name their space.** A Hub chat has no `spaceRoot`, so today `toolRoot` falls back to whichever space was last visible. In a Hub chat, every space-scoped tool (board, wiki, workstreams) takes a `space` argument, and a call without one fails with the list of spaces. The argument accepts a space id or name, resolved through the registry; an ambiguous name fails with the matches. Space chats keep their pinned root and ignore the argument. (Decided 2026-11-15.) |
| H31 | **Cross-space tools are Hub-only and ungated by mode.** A `gateHub` predicate exposes the list, dispatch and result tools to Hub-scope chats only. Familiar does not get them (H8). They ship in every experience mode (H14). |
| H32 | **Small PM writes mean cards and wiki pages.** From the Hub the chat may create, update and move cards and create and update wiki pages, always in a named space. No deletes. Anything that edits code or runs commands is dispatched (H9). |
| H33 | **Reads reach any registered space; dispatch wakes a space.** Board and wiki reads work on live and inactive spaces alike, straight from their `.kleron/` files. A dispatch into a space that isn't live makes it live in the background, without switching to it, the way a lazy relaunch does (H26). (Decided 2026-11-15.) |
| H34 | **A dispatch needs no approval of its own.** The dispatched chat runs under the target space's normal permission mode, and its own prompts reach the Needs-you inbox like any other chat's. (Open question 3; decided 2026-11-15.) |
| H35 | **A dispatch is a new chat in the space, marked as started from the Hub.** It uses the space's default agent unless the Hub chat names a brand and model, and runs without a worktree unless asked. The dispatch tool returns at once with the chat id (MCP calls die at 60s). A dispatch card in the Hub thread tracks it live (running, needs you, done or failed) with an Open button. The agent reads the outcome through the result tool when asked; nothing injects a turn into the Hub chat. (Decided 2026-11-15.) |
| H36 | **The inbox answers what it can and links to the rest.** Permission prompts and Familiar approvals get Allow and Deny right in the Needs-you inbox. `ask_user` questions and plan approvals open their space, since they need the thread's context. (Decided 2026-11-15.) |
| H37 | **The Hub chat's empty state shows off the cross-space tools.** The greeting reflects the moment (time of day, spaces restored at launch, how many items need you). The starters are built from the registry and the attention feed, and each leads into a Hub tool: "Catch me up on {space}", "What's blocking {needs-you space}?", "Summarise every board", "Send a task to {space}". Before a mode is picked it offers help choosing one, and with no spaces it offers to set up the first project. The starters ask questions; they don't duplicate the Spaces column or the inbox as navigation. (Decided 2026-11-15.) |
| H38 | **An SSH space is served by a Kleron helper on the host.** On connect, Kleron runs the system `ssh` binary (so `~/.ssh/config`, the agent, ProxyJump and Tailscale SSH work unchanged) and talks to a helper over that one stdio channel with JSON-RPC. The helper serves files, watch events, search, git, process spawns, terminals and port tunnels. No ControlMaster, since Windows' OpenSSH lacks it. Plain per-operation `ssh` commands and SFTP through `ssh2` were considered and rejected: watching and search need something resident on the host, and `ssh2` would reimplement the user's SSH config. (Decided 2026-11-16.) |
| H39 | **The helper runs on the host's own Node.** It is one bundled JS file run with the host's `node` (20 or later), uploaded to `~/.kleron-server/<version>/` when the host's copy doesn't match. It reuses main's own watch, search, git and pty code, and its protocol types live in `src/shared/`. A preflight explains what to install when Node is missing. A static Rust helper was weighed: no host dependency and a smaller footprint, but a second toolchain, a cross-compile matrix and protocol types kept in two languages. The protocol is the contract, so a native helper can replace this one later if missing Node turns out to be common. (Decided 2026-11-16.) |
| H40 | **One `SpaceHost` per space.** Each space context (P2-a) owns a `SpaceHost` with fs, spawn, pty, watch, search and tunnel operations. `LocalHost` wraps today's calls, and `SshHost` talks to the helper. Call sites move onto it one surface at a time. This supersedes [[spec-agent-sandboxing]]'s per-folder `ExecutionTarget`: its Layer B becomes a `SpaceHost` whose spawn wraps docker or `sbx`. (Decided 2026-11-16.) |
| H41 | **`SpaceHost` is transport, not policy.** Permission prompts, `toolGate`, gate hooks and Kleron tool gating sit above it, unchanged, and don't know whether a space is local. Remote work gets no gate of its own that could drift from the local one. The helper also enforces its own boundary on the host: a fixed set of operations (no eval), and file operations refused outside the space root and `~/.kleron-server`. A bug in main's path checks then can't reach the rest of the host. (Decided 2026-11-16.) |
| H42 | **A devcontainer space keeps its files local and runs its processes inside.** Explorer, Editor, Git, Wiki, Kanban, watch and search use the local folder through `LocalHost`. Agents, terminals, dev servers and language servers run in the container through `devcontainer up` and `devcontainer exec`, with paths mapped at that boundary only (the container often mounts the folder at `/workspaces/<name>`). This is the one exception to same-path mounts. (Decided 2026-11-16; lands in P5.) |
| H43 | **A dropped host retries quietly, then says so.** Kleron reconnects with backoff. After about 30 seconds unreachable, the tile and card show `unreachable` and the Needs-you inbox gets a notice with Retry and Suspend. Panels go read-only while the host is gone, and unsaved editor buffers are kept. Extends H13: remote processes still stop on disconnect (the helper kills its children when its stdin closes), and turns are marked interrupted. (Decided 2026-11-16.) |
| H44 | **Agent CLIs on a host are the user's to install and sign in.** Kleron forwards no credentials or API keys (sandboxing S7). A preflight checks each brand's CLI and sign-in on the host, and a failure names the command to run, with a button that opens a Kleron terminal on that host. (Decided 2026-11-16.) |
| H45 | **Every port forward rides the helper channel.** The Kleron MCP server is reverse-tunnelled, so a remote agent sees `127.0.0.1:<port>` and the token auth is unchanged. A dev server's port is forwarded the other way once Preview finds its URL in the remote output, and Preview loads the local end. One channel per host; no extra `ssh -R`/`-L` processes. The spike confirms HMR websockets survive it. (Decided 2026-11-16.) |
| H46 | **P4 is the SSH core; P5 finishes Detached Spaces.** P4: the spike, `SpaceHost` and the helper, files, git, watch, search and terminals, Claude, Codex and Cursor, language servers on the host, Preview over a tunnel, reconnect (H43) and the Add Detached Space flow. P5: devcontainer (H42), Kiro and HTTP-agentic client tools run through the host, and Familiar in Detached Spaces (gate hooks run on the host with its Node, from H39). Antigravity stays local-only (host language server). (Decided 2026-11-16.) |
| H47 | *Proposed:* **A Detached Space's chat DB stays on this machine,** under `userData` and keyed by space id. `.kleron/` stays in the remote folder, so it remains git-tracked there. (Open question 5.) |
| H48 | *Proposed:* **Adding a Detached Space picks from your SSH config.** The New split-button's Add Detached Space lists the `Host` entries in `~/.ssh/config` (plus a free-text host), connects, and browses the remote folders through the helper. Delegate file tools in a Detached Space read through its `SpaceHost` too. |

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

## P2 findings (WS35-5 spike, 2026-11-14)

**Recommendation** (decided 2026-11-14 as H21 to H29; language servers changed to H23's visible-only rule). Keep the renderer state of every live space, and limit how many grids stay mounted.

1. **Store state per space, for every live space.** Every project-scoped store keeps its state per space, keyed by space id. It is cheap (about 14 MB of heap for a busy space), and the existing caps already bound it: 512 KB of terminal output per tab and the WS20-10 chat LRU. It is also needed anyway. A background space keeps running (H2), so its terminal output, chat streams and permission prompts need somewhere to land, and the peek and Needs-you read them from there.
2. **A warm set of grids.** The visible space and the most recently visible ones stay mounted behind, 3 grids by default. Past that, the least recently visible grid unmounts and is rebuilt from its stores when you go back. Returning to a warm space takes 28 ms. Returning to an evicted one takes about 400 ms. Each warm grid costs about 63 MB of renderer memory.
3. **Language servers run only for warm spaces.** H2 doesn't list them as something that keeps running, and they are the largest per-space cost by far (see below).

Rejected:

- **Tear down and rehydrate from main.** It takes 830 ms to settle. As built, it also kills terminals and silently drops unsaved editor buffers. Making it lossless would need a scrollback buffer and an editor buffer store in main: more new machinery than per-space stores, and returns would still be slow.
- **Keep every live space mounted.** Memory grows linearly with no ceiling (H4 sets no cap), for spaces you may not revisit for hours.
- **One `PanelHost` that swaps layouts.** It avoids making Dockview multi-instance, but every switch between spaces then costs a remount: about 400 ms, with a 281 ms task that stalls the camera transition.

**How it was measured.** The test build was the integration branch plus spike-only hooks in `App.vue` (a `:key` on `PanelHost`, and extra "ghost" `PanelHost`s). It was a production renderer bundle on Electron 45.2.1, run headless (`--ozone-platform=headless`) with an isolated profile on Linux, in a 1440×920 window, and driven over CDP. Memory figures are PSS read from `/proc` after a forced GC. The test space was a clone of this repo (2,480 files) in the Orchestration preset, plus two terminal tabs (199 KB and 116 KB of output), four editor files and a 200-message chat (50 rendered, windowed). Figures are medians of 4 or 5 runs.

**Return to a space** (one space, as built in P1):

| Path | First frame | Main-thread long tasks | Longest task | What survives |
| --- | --- | --- | --- | --- |
| Grid kept behind the Hub (P1) | 28 ms | 0 ms | none | everything |
| Grid remounted, stores kept | 398 ms (602 ms on the first run) | 450 ms | 281 ms | store state; the grid is rebuilt |
| Close and reopen (today's switch path) | 118 ms (skeleton); settles at 823 ms | 713 ms | 221 ms | chat (reloaded from the DB). Terminals are killed, editor tabs are dropped, language servers restart |

The camera transition's 380 ms runs on top of all three by design. Only the first row is smooth through it.

**Renderer memory with several grids mounted** (behind the Hub). Ghost `PanelHost`s restore the same layout, with real xterm replays, CodeMirror and the chat transcript. They share one set of stores.

| Grids mounted | Renderer PSS | JS heap | DOM nodes |
| --- | --- | --- | --- |
| 0 (Hub, no space) | 174 MB | 40.8 MB | 1.4k |
| 1 | 306 MB | 94.9 MB | 26k |
| 2 | 371 MB | 133.5 MB | 50k |
| 3 | 432 MB | 171.4 MB | 75k |
| 4 | 501 MB | 210.0 MB | 99k |
| 5 | 560 MB | 248.1 MB | 123k |

Each extra grid adds about 63 MB of renderer memory, 38.5 MB of heap and 24.3k DOM nodes. The GPU process stays flat (about +2 MB per grid). Store state comes on top, about 14 MB of heap per busy space: the first space's 53 MB of heap minus its grid's 38.5 MB. The ghosts don't duplicate it. Five real spaces would therefore come to about 300 MB of heap. That total is derived from two measured parts, not measured directly.

**Outside the renderer, per space:**

- **Language servers: 836 MB** for the TS and Vue servers (two `tsserver`s, `typescript-language-server`, `vue-language-server`, `typingsInstaller`) after opening `.ts` and `.vue` files in this repo. Today there is one set per window, and `rebuildRegistry` disposes it on a switch. With N spaces kept live naively, that becomes N sets.
- **Native views: 18 to 20 MB** per static artifact `WebContentsView`, and hiding one (`setVisible(false)`) frees nothing. A dev-server preview's cost depends on the page.

**Found along the way:**

- **The `PanelHost` unmount leaks.** Each keyed remount leaks about 30 MB of heap and 23.6k DOM nodes, linearly over 14 cycles even after a forced GC. The real close-and-reopen path grows about 7 MB and 2k nodes per cycle. Anything that unmounts a grid (eviction, Close) needs this fixed first.
- **A project switch kills terminals from the renderer.** `terminal.ts` calls `killAll` on project close, although main would keep the PTYs. Main keeps no scrollback: the only copy is the renderer's 512 KB `outputBuffer` per tab.
- **A project switch drops dirty editor buffers without asking.** `code.ts` calls `clearAll` on project close. P1's strip switches between spaces through this path until P2.
- **Chat writes already route per conversation.** `chatDbHandlers.ts` keeps a conversation-to-project map (`homeOf`). It drops writes for a conversation whose project isn't the current one, and with live spaces those writes must land instead. This is the seam to reuse.
- **Chat agents' Kleron tools follow the window's project.** Only Familiar runs bind an MCP session to a root (`issueSession({ projectRoot })`). A chat session's binding has none, so its tool calls go through `toolRoot` to `getCurrentProjectPath()`. With live spaces, an agent in a background space would read and write the visible space's board and wiki. The Antigravity session doesn't pass `projectRoot` at all. Every chat session must pin its space's root (P2-a).

**What has to become per space.**

- *Renderer:* the singletons are listed below, in order of how hard they are to change.
  - `app.currentProject` and the workspace mirror.
  - The layout store's module-level `dockviewApi`, `restoreGeneration` and mode flags. Per space, with the visible space's API driving `resolvePosition`.
  - `chat._spaceConvId`, which becomes one focus per space. The LRU's bound-panel protection already covers several grids.
  - The code store's `editorRefs`, keyed by the fixed `PRIMARY_EDITOR_INSTANCE_ID`.
  - Terminal groups, git, kanban, wiki, prose, preview sessions and config, worktrees, task bindings, agent runs, background tasks, the insights feed, review and todo.
  - `useProjectLifecycle`, whose open and close today mean "switch". They become a space's open and close.
  - Layout snapshots are already keyed by project path in localStorage.
- *Native views:* `spaceVeiled` generalises cleanly. Each `PanelHost` provides `veiled = space isn't the visible one || switching`, and `useNativeViewOverlay` injects that instead of reading the module-level flag. Previews of live spaces stay alive but hidden (H2: their dev servers keep running). Artifact views follow their grid: eviction disposes them, and a remount recreates them.
- *Main* (`src/main/services/projectState.ts`):
  - **Singletons for one project:** `workspace`, the LSP manager's `_projectRoot`, git's cached `SimpleGit`, `kanbanService`, `workstreamService` and `wikiService` (they resolve through `getCurrentProjectPath`, and the wiki link cache isn't keyed by root), the kanban, wiki and workstream watchers, `proseConfigService` and `artifactStoreService`.
  - **Already keyed:**
    - Chat DBs, a `Map` by path.
    - `FileWatcherService` roots, a `Map`, but `start()` replaces the whole set.
    - Preview sessions, each tagged with `projectRoot`.
    - Claims, by path.
  - **Already global:** `ptyRegistry`, the MCP server (bindings per token, with an optional root), `AgentSessionService` and `InsightsBridge`.
  - **Seam for root resolution:** the `toolRoot` and `kanbanFor` family in `kleron-tools/core.ts`.

### Fixed now, on ws35/integration (2026-11-14)

P1's strip still switches spaces through the old close-and-reopen path, so these two bite before P2 ships:

- **The `PanelHost` unmount leak** (ce849c16). A heap snapshot showed `document` mousedown/mouseup listeners added in `onReady` that were never removed. Their closures held the ready event, and through it the old Dockview API, panels, Vue renderers and DOM. They now share an `AbortController` that unmount aborts. Measured again headless: 6 remounts hold DOM nodes flat (25.5k), and heap grows about 0.6 MB per cycle (was about 30 MB). Close-and-reopen grows about 0.2 MB per cycle (was about 7 MB).
- **Unsaved editor tabs get a prompt** (147baec6) before a project switch, close or quit drops them: Save all, Discard or Cancel (`useUnsavedEditorsGate`, in the shape of the leave-chat gate). Checked live on all three answers.

### P2 cards (cut 2026-11-14 as WS35-9 to WS35-19)

| # | Card | Depends on |
| --- | --- | --- |
| P2-a (WS35-9) | **Main: per-space contexts.** `projectState` holds a map of space contexts and a visible pointer. `project:setPath` becomes open, show, hide, suspend and close for a space. Claims follow H28. Chat DBs stay open per live space, and `homeOf` accepts any live space. Every chat session's MCP binding pins its space's root, for every brand (Antigravity included). | none |
| P2-b (WS35-10) | **Main: watchers and PM services per space.** `FileWatcherService` roots become additive. The kanban, wiki, workstream and prose watchers run per root, and the wiki cache is keyed by root. Services resolve their root through the `toolRoot` seam. Events carry a space id. | P2-a |
| P2-c (WS35-11) | **Renderer: per-space store state** (H21), keyed by space id. `useProjectLifecycle` becomes per space. Start with chat, terminal, code, layout and app/workspace (the stores with live work), then the rest. Terminals are no longer killed on a switch. | P2-a |
| P2-d (WS35-12) | **Multi-grid warm set** (H21). One `PanelHost` per warm space, with a Dockview API per space. Native views get a per-grid veil (the generalised `spaceVeiled`). Eviction is least recently visible first. The `hub.warmSpaces` setting has tier values (default 3, Lite 2) and a Settings control. | P2-c (the leak fix is in) |
| P2-e (WS35-13) | **Cold-return veil and hover prewarm** (H22). | P2-d |
| P2-f (WS35-14) | **Language servers follow the visible space** (H23), with the roughly 2 minute grace after hide. Reattach on show (`rebuildRegistry` already reattaches open documents). | P2-a, P2-d |
| P2-g (WS35-15) | **Suspend and Close** (H24), with H25's busy-space dialog. | P2-b, P2-c |
| P2-h (WS35-16) | **Background attention in P2.** The tile's needs-you dot, the logo's attention cycle and the H19 strip sort run on per-space permission and `ask_user` state. P3 adds the full inbox and Familiar approvals. | P2-c |
| P2-i (WS35-17) | **Peek and multiple live tiles.** The peek hangs off the Hub's live cards and the strip's tiles as a hover popover. Multiple live tiles, Back to last space, and the Spaces menu's Open list with several entries. | P2-c, P2-g |
| P2-j (WS35-18) | **Relaunch restores live spaces, lazily** (H26), honouring `startup.reopenLastProject`. | P2-a, P2-c, P2-d |
| P2-k (WS35-19) | **Claim refusal names the holder** (H28). | P2-a |

P2-b and P2-c can run in parallel after P2-a. They touch different processes, but both need the space id shape in `src/shared/` frozen first, inside P2-a. Each card ships its own palette entries, shortcuts and settings keys (standing policy).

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
  suspended?: boolean           // parked by Suspend (H24); cleared on open or Close
  lastOpened: string
}
```

Runtime state is derived, never stored: `live` (loaded in main; shown as a card), `inactive` (closed; shown in the list), `unreachable` (detached target not answering). A live space reports `running`, `idle` or `needs-you`, plus the time of its oldest unresolved attention item, which drives the strip order (H19). `pinned` also decides which inactive spaces appear in the strip (H16). `suspended` is stored, unlike the runtime states, because it is the user's choice, like a pin (WS35-15). A suspended space is inactive, but its tile stays in the strip, dimmed, until it is opened again or closed.

## Phases

**P1: Surface and registry.** The Hub view replaces `/welcome`. Registry, migration, cards and list, collapse behaviour, Vivi in the right column. The logo becomes the toggle and the Spaces strip ships with its Hub button, the current space's tile and pinned tiles in their fixed slots (click opens; the hover preview shows location and last opened). Runs on today's one-space runtime, so only the current space can be live. The current space stays mounted behind the Hub. The Spaces menu, palette commands and settings keys ship here too, as does Back to <space> from the Hub (one live space). The logo's attention animation and the H19 sort are built but stay dormant until P3's feed. Shippable alone.

**P2: Live spaces.** Main-process state becomes per space: `projectState.ts` holds a map of space contexts plus a "visible" pointer; each live space keeps its chat DB, watchers, dev servers and claims. `project:setPath` becomes show/hide rather than teardown. Suspend and Close are added. Native views (Preview, Artifacts) hide when their space is not visible. The renderer keeps every live space's store state and a warm set of mounted grids (H21, H22). Language servers follow the visible space (H23). Suspend and Close follow H24 and H25, a relaunch follows H26, and background prompts light the tile, the logo and the strip order (P2-h). The cards are WS35-9 to WS35-19 (see P2 findings). 0.28.0 ships with P2. The peek ships here, as a hover popover on both the Hub's live cards and the strip's tiles, along with multiple live tiles and Back to last space.

**P3: Cross-space tools and inbox.** Hub-only MCP tools, modelled on `kleron_familiar_handoff`/`_result`: list spaces and status, read a named space's board and wiki (existing tools gain an optional space argument resolved through `toolRoot`), dispatch a chat into a space, read its result. The Needs-you inbox aggregates permission prompts, `ask_user`, Familiar approvals and unreachable notices from every live space, fed by the same events as the WS34 `attention` notification. The logo's attention signal, the `needs-you` tile dot and the H19 sort come alive here, on the same feed (the code already exists from the proof). Until then unpinned live tiles fall back to the order they were opened in. Settled 2026-11-15 as H30 to H37. Unreachable notices need Detached Spaces, so they land with P4.

### P3 cards (cut 2026-11-15 as WS35-21 to WS35-26)

| # | Card | Depends on |
| --- | --- | --- |
| P3-a (WS35-21) | **Space argument and `gateHub`** (H30, H31, H32). A registry resolver (id or name, ambiguous fails), an optional `space` argument on the board, wiki and workstream tools resolved through `toolRoot`, and per-root services for inactive spaces (H33 reads). Hub chats fail without a space instead of falling back to `getPmRoot()`. No deletes from the Hub. | none |
| P3-b (WS35-23) | **`kleron_spaces_list`.** Every registered space with its runtime state (live, inactive, suspended), status (running, idle, needs you), pending attention items, board counts and branch, from the peek's data sources. | P3-a |
| P3-c (WS35-24) | **Dispatch and result** (H33, H34, H35). Main can create a conversation in a named space, waking it in the background if it isn't live, marked as started from the Hub. `kleron_space_dispatch` returns the chat id at once; `kleron_space_result` reports status and the final reply. | P3-a |
| P3-d (WS35-25) | **Dispatch card in the Hub thread** (H35). Live status and an Open button, driven by the dispatched chat's turn and attention state. | P3-c |
| P3-e (WS35-22) | **Inbox inline actions** (H36). Allow and Deny on permission prompts and Familiar approvals from every live space. `ask_user` and plan approvals open their space. Check that the existing `useNeedsYou` feed covers every live space, not only the visible one. | none |
| P3-f (WS35-26) | **Hub chat empty state** (H37). A greeting tied to the moment, and starters built from the registry and attention feed. Fallbacks for no mode and no spaces. | P3-b, P3-c |

P3-a, P3-e and the greeting half of P3-f can start in parallel. P3-b and P3-c both touch the Kleron tool registry, so they run one after the other.

**P4: Detached Spaces, SSH core.** Settled 2026-11-16 as H38 to H48. A `SpaceHost` per space (H40), with `LocalHost` first and then `SshHost` over the helper (H38, H39). Files, git, watch, search, terminals, Claude, Codex and Cursor, language servers on the host, and Preview over a tunnel (H45) all reach the host through it. It also brings reconnect and the `unreachable` notice (H43), agent preflight (H44) and the Add Detached Space flow (H48). Unreachable notices from P3 land here.

**Where P4 starts.** Found by a main-process survey on 2026-11-16, before the spike:

- **No seam exists yet.** About 15 main modules call `fs` directly: `fileOps.ts`, `filesystemHandlers.ts`, the Kanban, Wiki and Workstream services (about 30 sync sites with their own tmp-and-rename writes), artifacts, formatter, LSP and the preview config detection. `pathConfinement`/`assertWithinWorkspace` is the only shared piece.
- **Process spawns are split.** There are about 25 `spawn`/`execFile` sites. `resolveSpawnTarget` (`src/main/platform/executable.ts`) only fixes Windows shims, and Claude (`ClaudeStreamSession.ts`), the HTTP-agentic and Kiro shell tools and the gate hook spawn directly.
- **Some pieces are close to seams already.** Git mostly runs through `createGit` (`git/gitService.ts`), with `WorktreeService.runGit` as a second path. Terminals live in `TerminalManager`, plus Preview's own `pty.spawn`. LSP has one `createTransport({ command, cwd })`. Search is one ripgrep class, plus `proseSearch`'s in-process walk.
- **Watching and Preview assume local.** The watchers are four chokidar classes plus one `fs.watch`. Preview scrapes a `localhost` URL from its pty output.
- **The registry already models SSH.** `ssh` and `devcontainer` locations exist in `store/schema.ts` and `shared/spaces.ts`. Hub tools return `null` for them today.

### P4 cards

| # | Card | Depends on |
| --- | --- | --- |
| P4-0 (WS35-27) | **Spike: the SSH helper channel.** A throwaway helper over `ssh` stdio, run against a LAN host and a Tailscale host. Measure: connect and upload time; round trips for readdir, readFile and stat on a large repo; chokidar events relayed; ripgrep streaming; a pty over the channel (resize, signals, Ctrl+C); the MCP reverse tunnel with Claude, Codex and Cursor configs; a forwarded Vite dev server in Preview, HMR included; children killed when the channel drops (the whole process group: a SIGKILLed client orphans Codex, per sandboxing §8 B4); Windows `ssh.exe`. Added from the sandboxing probe: Claude's native sandbox on the host (bubblewrap and socat present, refusal text), git identity on the host, and the S9 git guard's cost over the channel. Report findings here and cut P4-a onward. | none |

Provisional, cut after the spike: `SpaceHost` + `LocalHost` with call sites moved surface by surface; the helper and `SshHost`; Explorer, Editor and Git over the host; watchers and PM services over the host; search; terminals; agent spawns (Claude onto the seam) with preflight; MCP and Preview tunnels; language servers on the host; reconnect and `unreachable`; Add Detached Space.

**P5: Detached Spaces, the rest.** Devcontainer spaces (H42) through a `DevcontainerHost`. Kiro's and HTTP-agentic's client tools run through the space's host, so those brands stop refusing Detached Spaces (sandboxing S5). Familiar in Detached Spaces: the gate hooks run on the host with the helper's Node, and their callback goes through the MCP tunnel (H45). Cut after P4 lands.

## Conflicts with existing drafts

- **Sandboxing S2 (same-path mounts)** is superseded for Detached Spaces by H12. Devcontainers map paths at the exec boundary (H42).
- **Sandboxing S3 (attach only)** holds for SSH. Devcontainer is the one case where Kleron starts the target (`devcontainer up`).
- **Sandboxing S4 and §5.1 (`ExecutionTarget` in `resolveSpawnTarget`)** are superseded by `SpaceHost` (H40). Layer B becomes a `SpaceHost`.
- **Sandboxing S6 (Familiar stays local)** holds through P4. Familiar reaches Detached Spaces in P5, once the gate hooks run on the host (H46).
- **Sandboxing probe findings (WS11-10, 2026-11-29, [[spec-agent-sandboxing]] §8)** bear on P4 and P5:
  - **Confirmed:** stream-json passes through an exec wrapper unchanged. H45's reverse tunnel is the right MCP route: every container-network route hit a problem, namely the host firewall (`ufw` drops `docker0`), Podman's loopback mapping, and the WS38-4 Host check.
  - **H43 needs a process-group kill.** Docker's exec never forwarded SIGTERM, and Codex stops reading stdin after its prompt, so a helper that only closes its child's stdin leaves Codex running.
  - **Layer A runs where the agent runs.** WS44's native sandboxes need bubblewrap and socat **on the host**. The S9 git guard (`gitConfigGuard.ts`) reads `.git` with local `fs` and a local `git`, so in a Detached Space it has to go through `SpaceHost`, or sandboxed Codex is refused there.
  - **Devcontainers are Docker containers,** so the Docker findings apply to H42 (open question 11).

## Non-goals

- Team or multi-user features, cloud hosting, a relay service.
- Building images, compose files, or a container lifecycle UI.
- A remote Kleron node (deferred, H10).
- Project tabs or one window per space (H1).
- A project manager inside a space (H16).

## Open questions

1. **Renderer state for a backgrounded space.** *Resolved 2026-11-14 as H21 and H22,* from the WS35-5 findings: store state is kept for every live space, a warm set keeps its grids mounted, and a cold return is veiled and prewarmed on hover.
2. **Hub chat storage.** *Resolved (WS35-2):* the scratch DB is the Hub's own chat DB, whether or not a space is open. Conversations are no longer adopted into a space when it opens; an explicit "Move to space" comes later. Hub chats pin no project cwd and never cut a worktree.
3. **Dispatch approval.** *Resolved 2026-11-15 as H34:* never. The dispatched chat's own permission prompts reach the inbox.
4. **Familiar and Detached Spaces.** *Resolved 2026-11-16 as H46:* allowed in P5, once the gate hooks run on the host.
5. **Where a Detached Space's chat DB lives.** *Proposed as H47:* local, under `userData`, keyed by space id. `.kleron/` stays in the remote folder so it remains git-tracked.
6. **Resource limits.** *Resolved as H27:* no cap and no idle auto-suspend. Kleron limits its own cost through the warm set (H21) and language servers (H23).
7. **Cross-instance claims.** *Resolved as H28:* one claim per live space, released on Suspend or Close, never on hide. A second instance writing the same `.kleron/` files and branches would collide. Only one instance runs per userData, so in practice this is the dev build against the packaged one.
8. **Idle but open.** *Resolved as H29:* an idle space stays live until it is closed.
9. **Release target and workstream number.** *Resolved:* WS35, released as 0.28.0. 0.28.0 waits for P2, since P1 alone isn't feature complete.
10. ~~**macOS navigation.**~~ Resolved 2026-11-13 as H20. The traffic lights pushed the logo about 72px past the strip it opens. Three corner concepts were mocked up (artifacts `macos-spaces-strip-00-the-problem` and A to C; sources and generator in `docs/plans/hub-mac/`); B was chosen. Still to verify on a Mac: where the lights reappear during the full-screen reveal (pointer at the top edge), and whether `env(titlebar-area-x)` follows a moved `trafficLightPosition`.
11. **How a devcontainer space reaches Kleron's MCP, and with what identity** (from the sandboxing probe, P5). H42 runs agents through `devcontainer exec` but doesn't route MCP. The Docker findings for a container are: the host firewall drops bridge traffic, there is no `host.docker.internal` without `--add-host`, the Host check rejects the gateway name, files are root-owned unless the exec runs as the host uid, there's no git identity inside, and SIGTERM isn't forwarded. *Lean:* start the same helper inside the container with `devcontainer exec node …` and use H45's tunnel and H43's lifecycle unchanged, so a `DevcontainerHost` is mostly an `SshHost` with a different launcher. Needs Node in the container, and the preflight says so. Check `devcontainer exec`'s `remoteUser` and uid update and whether it copies `.gitconfig` before relying on them.
