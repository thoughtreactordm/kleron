import { defineStore } from 'pinia'
import { computed, ref, shallowReactive } from 'vue'
import type { Project } from '../types'
import type { OpenWorkspaceResult } from '@shared/workspace'
import { sameLocalPath } from '@shared/platform'
import {
  describeRestoreFailures,
  localPath,
  type ClaimHolder,
  type LiveSpace,
  type SpaceEntry,
  type SpaceId,
  type SpaceKind
} from '@shared/spaces'
import { recordSpace } from '../utils/recordSpace'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { shownSpaceId, spaceSlots } from '../composables/spaceScope'
import { useWorkspaceStore } from './workspace'
import { useOnboardingStore } from './onboarding'
import { confirmEndSpace, type SpaceEnding } from '../composables/useUnsavedEditorsGate'
import { notifyError } from '../utils/notifyError'

/** `openProject`'s outcome: refused while another instance holds the project (H28). */
export type OpenProjectResult = { ok: true } | { ok: false; holder: ClaimHolder | null }

/** A live space as this window opened it: what `space:open` took. */
export interface OpenSpace {
  kind: SpaceKind
  /** The project folder or workspace file it was opened from. */
  path: string
}

export const useAppStore = defineStore('app', () => {
  // Each live space's project: its PM root (WS35-11). `currentProject` is the
  // shown space's.
  const slots = spaceSlots(() => ({ project: null as Project | null }))
  const currentProject = slots.field('project')
  /** The spaces this window has open, by id, in the order they opened. */
  const openSpaces = shallowReactive(new Map<SpaceId, OpenSpace>())
  const liveSpaceIds = computed(() => [...openSpaces.keys()])
  /**
   * Live spaces a relaunch brought back that haven't been shown yet (H26).
   * Their stores open on first show, since a space opens as the shown one.
   */
  const unopened = new Set<SpaceId>()
  /** The spaces `restoreLiveSpaces` brought back at boot, for the Hub chat's greeting (H37). */
  const restoredSpaceIds = ref<SpaceId[]>([])

  const isFileExplorerOpen = ref(false)
  const isTerminalPanelOpen = ref(false)
  const isAgentsPanelOpen = ref(false)
  const terminalFullscreen = ref(false)
  const terminalPanelHeight = ref(280)
  const fileExplorerWidth = ref(260)
  const agentsPanelWidth = ref(320)

  // The open project is the PM root: when it moves to another folder of the
  // workspace, follow it, or everything reading `currentProject.path` (default
  // chat/terminal cwd, slash commands, window title, git) keeps using the old
  // folder. Not a project switch: nothing is torn down. Main already moved the
  // boot pointer. A name taken from the old folder becomes the new folder's.
  useWorkspaceStore().onPmRootChange((next, prev) => {
    const project = currentProject.value
    if (!project) return
    currentProject.value = {
      path: next.path,
      name: project.name === prev.name ? next.name : project.name
    }
  })

  /** The live set as main last announced it. Read after an await, never before. */
  let latestLive: LiveSpace[] = []

  // A space main made live that this window has no tile for: today a remote
  // device's `space:open` (spec-kleron-remote R1-7). Subscribed here rather
  // than in the bootstrap because the handler is this store's own state, and
  // the subscription lives as long as the window does. Optional call because a
  // store test's `window.api` stub need not carry every channel.
  window.api.onSpaceLiveChanged?.((spaces) => {
    void adoptNewLiveSpaces(spaces).catch((error: unknown) => {
      notifyError({
        title: "Couldn't add a space that was opened remotely",
        description: 'It is open, but this window has no tile for it. Reload to pick it up.',
        error
      })
    })
  })

  /** A live space's project (its PM root), shown or not. */
  function projectFor(id: SpaceId | null): Project | null {
    return slots.peek(id)?.project ?? null
  }

  function findOpen(kind: SpaceKind, path: string): SpaceId | null {
    for (const [id, open] of openSpaces) {
      if (open.kind === kind && sameLocalPath(open.path, path)) return id
    }
    return null
  }

  /**
   * Serializes space transitions so rapid switches (warm ↔ warm or warm ↔ cold)
   * never interleave `emitLeave` / `emitShow` / `freezeGrid` / `activateGrid`,
   * and a newer switch cancels any queued older one before it runs IPC.
   */
  let presentSeq = 0
  let presentInFlight = 0
  let presentChain: Promise<unknown> = Promise.resolve()
  const isSwitchingSpace = ref(false)

  type PresentResult =
    | { status: 'shown'; prev: SpaceId | null; project: Project | null }
    | { status: 'superseded' }
    | { status: 'unknown' }

  /**
   * Make `id` the shown space: show it in main, leave the one shown, re-sync
   * `id`'s workspace mirror (main's `workspace:get` answers for the visible
   * space), then flip the stores and tell them. `project` resolves once the
   * mirror is current. The flip comes right before the show callbacks, whose
   * first job is swapping the grid, so the outgoing grid never renders the
   * incoming space's state.
   */
  function present(id: SpaceId, project: () => Project | null): Promise<PresentResult> {
    const seq = ++presentSeq
    presentInFlight += 1
    isSwitchingSpace.value = true
    const run = presentChain.then(async (): Promise<PresentResult> => {
      try {
        if (seq !== presentSeq) return { status: 'superseded' }
        const prev = shownSpaceId.value
        const lifecycle = useProjectLifecycle()
        if (!(await window.api.spaceShow(id)).ok) return { status: 'unknown' }
        if (seq !== presentSeq) return { status: 'superseded' }
        if (prev === id) {
          // Already shown (an earlier in-flight switch away was superseded);
          // main is re-synced above and no leave/show transition is needed.
          return { status: 'shown', prev, project: project() }
        }
        if (prev) await lifecycle.emitLeave(prev)
        if (seq !== presentSeq) return { status: 'superseded' }
        await useWorkspaceStore().refresh(id)
        if (seq !== presentSeq) return { status: 'superseded' }
        const shown = project()
        slots.for(id).project = shown
        shownSpaceId.value = id
        isFileExplorerOpen.value = true
        await lifecycle.emitShow(id, prev)
        if (seq === presentSeq) {
          await window.api.storeSet('activeProject', shown?.path ?? null)
        }
        return seq === presentSeq
          ? { status: 'shown', prev, project: shown }
          : { status: 'superseded' }
      } finally {
        presentInFlight -= 1
        if (presentInFlight === 0) isSwitchingSpace.value = false
      }
    })
    presentChain = run.catch(() => {
      // errors surface to the caller of `present`; keep the serialization queue alive
    })
    return run
  }

  /** Record the shown space in the registry, which orders the Hub's lists. */
  async function recordShown(open: OpenSpace, project: Project | null): Promise<void> {
    if (open.kind === 'workspace') await useWorkspaceStore().recordWorkspaceSpace()
    else if (project) {
      await recordSpace({
        kind: 'project',
        name: project.name,
        location: { type: 'local', path: open.path }
      })
    }
  }

  /**
   * Show a space this window already has open. The space left keeps running
   * (H2): its terminals, chats and editor tabs are there when it comes back.
   * Resolves true only when `id` actually became (or already was) the shown space.
   */
  async function showSpace(id: SpaceId): Promise<boolean> {
    const open = openSpaces.get(id)
    if (!open) return false
    // Only short-circuit when idle; if a switch away from `id` is in flight,
    // queue through `present` so `id` supersedes it cleanly.
    if (id === shownSpaceId.value && presentInFlight === 0) return true
    const result = await present(id, () => projectFor(id))
    if (result.status === 'superseded') return false
    if (result.status === 'shown') {
      await recordShown(open, result.project)
      if (unopened.delete(id) && result.project) {
        await useProjectLifecycle().emitOpen(result.project, id)
      }
      return shownSpaceId.value === id
    }
    // Main no longer has it live: forget it here too.
    unopened.delete(id)
    openSpaces.delete(id)
    await useProjectLifecycle().emitClose(id)
    slots.drop(id)
    notifyError({
      title: "Couldn't switch to the space",
      description: 'It is no longer open. Open it again from the Hub.'
    })
    return false
  }

  /** Open a space main hasn't given this window yet, and show it. */
  async function adopt(id: SpaceId, open: OpenSpace, project: () => Project | null): Promise<void> {
    openSpaces.set(id, open)
    const result = await present(id, project)
    if (result.status === 'superseded') return
    // Only a space closed in main between its open and its show lands here.
    if (result.status === 'unknown') {
      openSpaces.delete(id)
      throw new Error('The space closed while it was opening.')
    }
    await recordShown(open, result.project)
    if (result.project) await useProjectLifecycle().emitOpen(result.project, id)
  }

  /**
   * Take a space main made live without showing it: a relaunch's hidden spaces
   * (H26), or one a Hub dispatch woke (H33). It becomes a live tile whose stores
   * open on its first show, through the cold return. A space this window
   * already has open is left as it is.
   */
  function adoptHidden(id: SpaceId, open: OpenSpace, project: Project): void {
    if (openSpaces.has(id)) return
    openSpaces.set(id, open)
    slots.for(id).project = project
    unopened.add(id)
  }

  /**
   * The live spaces this window has no tile for yet, each with what `adopt`
   * and `adoptHidden` need. Shared by the boot restore and the live-changed
   * watcher below, which differ only in what they do with the visible one.
   *
   * A space with no registry entry, no local path or no PM root is skipped:
   * there is nothing to open it from.
   */
  function unknownLiveSpaces(
    live: LiveSpace[],
    entries: SpaceEntry[]
  ): { id: SpaceId; open: OpenSpace; project: Project; visible: boolean }[] {
    const out: { id: SpaceId; open: OpenSpace; project: Project; visible: boolean }[] = []
    for (const space of live) {
      const entry = entries.find((e) => e.id === space.id)
      const at = entry ? localPath(entry) : null
      if (!entry || !at || !space.pmRoot || openSpaces.has(space.id)) continue
      out.push({
        id: space.id,
        open: { kind: space.kind, path: at },
        project: { path: space.pmRoot, name: entry.name },
        visible: space.visible
      })
    }
    return out
  }

  /**
   * Take a space main made live while this window was running — today a remote
   * device's `space:open` (spec-kleron-remote R1-7).
   *
   * Always hidden, whatever the live set says about visibility: what this
   * window shows is this window's business, and a phone opening a space must
   * not move the grid in front of whoever is at the desk. It becomes a live
   * tile in the strip, which is how the person finds it.
   */
  async function adoptNewLiveSpaces(live: LiveSpace[]): Promise<void> {
    latestLive = live
    // Main rebroadcasts the whole live set on every show, hide, suspend and
    // close, so "nothing new here" is the common case by far — and it must not
    // cost a registry read.
    if (live.every((space) => openSpaces.has(space.id))) return
    const entries = await window.api.spacesList()
    // `latestLive` rather than the snapshot this call arrived with: a space
    // closed or suspended while the registry read was in flight is gone from
    // the newer set, and adopting it from the stale one would leave a tile for
    // a space main no longer has.
    for (const space of unknownLiveSpaces(latestLive, entries)) {
      adoptHidden(space.id, space.open, space.project)
    }
  }

  /**
   * Take over the spaces main has live at boot (H26): the ones it brought back
   * from the last quit, or after a reload every live one. The visible space
   * opens as the shown one, so only its grid mounts. The others become live
   * tiles whose stores open on their first show, through the cold return. The
   * spaces main couldn't bring back get one notice.
   */
  async function restoreLiveSpaces(): Promise<void> {
    const [live, entries] = await Promise.all([window.api.spaceList(), window.api.spacesList()])
    // Same experience-mode gate as openProject (WS24-5).
    if (live.length > 0 && useOnboardingStore().requireMode()) {
      let visible: { id: SpaceId; open: OpenSpace; project: Project } | null = null
      for (const space of unknownLiveSpaces(live, entries)) {
        if (space.visible) {
          visible = space
          continue
        }
        adoptHidden(space.id, space.open, space.project)
      }
      if (visible) {
        const shown = visible
        await adopt(shown.id, shown.open, () => shown.project)
      }
      restoredSpaceIds.value = live.map((s) => s.id).filter((id) => openSpaces.has(id))
    }
    const failures = await window.api.spaceTakeRestoreFailures()
    if (failures.length > 0) notifyError(describeRestoreFailures(failures))
  }

  /**
   * Open (or switch to) a project. A project already live in this window is
   * shown; the space left keeps running. Refuses without touching the shown
   * space when it's open in another Kleron instance, and names that instance
   * (`notifyClaimRefused`) — no two instances may share a project's
   * watchers/SQLite/board writes.
   *
   * Until an experience mode is picked (WS24-5) it opens the onboarding wizard
   * instead and returns ok: the request was handled, and callers must not
   * report it as "already open".
   */
  async function openProject(project: Project): Promise<OpenProjectResult> {
    if (!useOnboardingStore().requireMode()) return { ok: true }
    const live = findOpen('project', project.path)
    if (live) {
      await showSpace(live)
      return { ok: true }
    }
    // Pre-check so a refused open never runs anything. The atomic claim in
    // `space:open` is still the real guard against races.
    const holder = await window.api.projectClaimHolder(project.path)
    if (holder) return { ok: false, holder }
    const result = await window.api.spaceOpen({
      kind: 'project',
      path: project.path,
      name: project.name
    })
    if (!result.ok) return { ok: false, holder: result.holder ?? null }
    await adopt(result.spaceId, { kind: 'project', path: project.path }, () => project)
    return { ok: true }
  }

  /**
   * Open a `.kleron-workspace.json` (WS19-16) as a space, or show it when it is
   * live already. Main loads the multi-folder workspace; its PM root becomes
   * the space's project.
   */
  async function openWorkspaceFile(filePath: string): Promise<OpenWorkspaceResult> {
    // Same experience-mode gate as openProject.
    if (!useOnboardingStore().requireMode()) return { ok: true, unavailable: [] }
    const live = findOpen('workspace', filePath)
    if (live) {
      await showSpace(live)
      return { ok: true, unavailable: [] }
    }
    const result = await window.api.spaceOpen({ kind: 'workspace', path: filePath })
    if (!result.ok) return { ok: false, unavailable: result.unavailable }
    await adopt(result.spaceId, { kind: 'workspace', path: filePath }, () => {
      const ws = useWorkspaceStore().workspaceFor(result.spaceId)
      const pm = ws?.folders.find((f) => f.id === ws.pmRootId) ?? null
      return pm ? { path: pm.path, name: ws!.name } : null
    })
    return { ok: true, unavailable: result.unavailable }
  }

  /**
   * Suspend or Close a space (H24), the shown one by default. Both stop what
   * main runs for it (agent sessions, dev servers, watchers, language servers,
   * the claim) and drop its state here, terminals included. Suspend keeps its
   * tile in the strip, dimmed; Close drops it to the Hub's Inactive list. A
   * busy space, or one with unsaved editors, asks first, and a cancel keeps it
   * open (H25). Ending the shown space lands in the Hub. Closing a suspended
   * space, which isn't live, just unparks it.
   */
  async function endSpace(
    how: SpaceEnding,
    id: SpaceId | null = shownSpaceId.value
  ): Promise<void> {
    if (!id) return
    if (!openSpaces.has(id)) {
      if (how === 'close') await unparkSpace(id)
      return
    }
    if (!(await confirmEndSpace(id, how))) return
    // Supersede any queued switch and wait for an active transition to finish
    // before tearing down lifecycle state.
    presentSeq += 1
    await presentChain
    const lifecycle = useProjectLifecycle()
    const wasShown = id === shownSpaceId.value
    if (wasShown) await lifecycle.emitLeave(id)
    try {
      await (how === 'suspend' ? window.api.spaceSuspend(id) : window.api.spaceClose(id))
    } catch (err) {
      notifyError({
        title: how === 'suspend' ? "Couldn't suspend the space" : "Couldn't close the space",
        error: err
      })
    }
    openSpaces.delete(id)
    unopened.delete(id)
    if (wasShown) {
      shownSpaceId.value = null
      await useWorkspaceStore().refresh()
      await window.api.storeSet('activeProject', null)
      isFileExplorerOpen.value = false
      isTerminalPanelOpen.value = false
      terminalFullscreen.value = false
      await lifecycle.emitShow(null, id)
    }
    await lifecycle.emitClose(id)
    slots.drop(id)
  }

  /** Drop a suspended space's tile: it goes to the Hub's Inactive list. */
  async function unparkSpace(id: SpaceId): Promise<void> {
    try {
      await window.api.spaceClose(id)
    } catch (err) {
      notifyError({ title: "Couldn't close the space", error: err })
    }
  }

  /** Close a space, the shown one by default. */
  function closeSpace(id: SpaceId | null = shownSpaceId.value): Promise<void> {
    return endSpace('close', id)
  }

  /** Suspend a space, the shown one by default. */
  function suspendSpace(id: SpaceId | null = shownSpaceId.value): Promise<void> {
    return endSpace('suspend', id)
  }

  /** File > Close: end the shown space. Reports its own failure and never rejects. */
  async function closeProject(): Promise<void> {
    try {
      await closeSpace()
    } catch (error) {
      notifyError({ title: "Couldn't close the project", error })
    }
  }

  function toggleFileExplorer(): void {
    isFileExplorerOpen.value = !isFileExplorerOpen.value
  }

  function toggleTerminalPanel(): void {
    if (isTerminalPanelOpen.value) {
      terminalFullscreen.value = false
    }
    isTerminalPanelOpen.value = !isTerminalPanelOpen.value
  }

  function toggleAgentsPanel(): void {
    isAgentsPanelOpen.value = !isAgentsPanelOpen.value
  }

  function toggleTerminalFullscreen(): void {
    terminalFullscreen.value = !terminalFullscreen.value
  }

  function setTerminalPanelHeight(height: number, maxHeight = 500): void {
    terminalPanelHeight.value = Math.max(120, Math.min(maxHeight, height))
  }

  function setFileExplorerWidth(width: number): void {
    fileExplorerWidth.value = Math.max(180, Math.min(480, width))
  }

  function setAgentsPanelWidth(width: number): void {
    agentsPanelWidth.value = Math.max(200, Math.min(600, width))
  }

  return {
    currentProject,
    liveSpaceIds,
    restoredSpaceIds,
    isSwitchingSpace,
    projectFor,
    showSpace,
    restoreLiveSpaces,
    adoptNewLiveSpaces,
    adoptHidden,
    closeSpace,
    suspendSpace,
    isFileExplorerOpen,
    isTerminalPanelOpen,
    isAgentsPanelOpen,
    terminalFullscreen,
    terminalPanelHeight,
    fileExplorerWidth,
    agentsPanelWidth,
    openProject,
    openWorkspaceFile,
    closeProject,
    toggleFileExplorer,
    toggleTerminalPanel,
    toggleAgentsPanel,
    toggleTerminalFullscreen,
    setTerminalPanelHeight,
    setFileExplorerWidth,
    setAgentsPanelWidth
  }
})
