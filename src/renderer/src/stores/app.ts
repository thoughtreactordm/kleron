import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Project } from '../types'
import type { OpenWorkspaceResult } from '@shared/workspace'
import { recordSpace } from '../utils/recordSpace'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { useWorkspaceStore } from './workspace'
import { useOnboardingStore } from './onboarding'
import { confirmLeaveDirtyEditors } from '../composables/useUnsavedEditorsGate'

export const useAppStore = defineStore('app', () => {
  const currentProject = ref<Project | null>(null)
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

  /**
   * Open (or switch to) a project. Returns `false` without touching the current
   * project when it's already open in another Kleron instance — no two instances
   * may share a project's watchers/SQLite/board writes.
   *
   * Until an experience mode is picked (WS24-5) it opens the onboarding wizard
   * instead and returns `true`: the request was handled, and callers must not
   * report it as "already open". The same goes for a switch the user cancels at
   * the unsaved-editors prompt: nothing changes, and it returns `true`.
   */
  async function openProject(project: Project): Promise<boolean> {
    if (!useOnboardingStore().requireMode()) return true
    const lifecycle = useProjectLifecycle()
    const workspaceStore = useWorkspaceStore()

    // Pre-check so a refused open never tears down the project already open. The
    // atomic claim in `project:setPath` is still the real guard against races.
    if (project.path !== currentProject.value?.path) {
      if (await window.api.isProjectClaimed(project.path)) return false
    }

    // If switching projects, close the old one first
    if (currentProject.value) {
      if (!(await confirmLeaveDirtyEditors())) return true
      await lifecycle.emitClose()
      await window.api.projectSetPath(null)
    }

    const result = await window.api.projectSetPath(project.path)
    // project:setPath doesn't broadcast workspace:changed. Re-sync the mirror here,
    // before emitOpen, so stores initialising for the new project see its folders.
    await workspaceStore.refresh()
    if (!result?.ok) {
      // Lost a race: another instance claimed it since the pre-check. The old
      // project has already been released above; land on a fresh state.
      currentProject.value = null
      return false
    }
    await window.api.storeSet('activeProject', project.path)
    await recordSpace({
      kind: 'project',
      name: project.name,
      location: { type: 'local', path: project.path }
    })
    currentProject.value = project
    isFileExplorerOpen.value = true

    await lifecycle.emitOpen(project)
    return true
  }

  /**
   * Open a `.kleron-workspace.json` (WS19-16). The multi-folder registry is
   * authoritative in main via `workspace:open`; here we tear down the outgoing
   * project's renderer state, swap `currentProject` to the loaded PM root, and
   * re-run the project lifecycle so git/chat/etc. re-scope. Deliberately does
   * NOT call `project:setPath` — that rebuilds an implicit single-folder
   * workspace and would collapse the multi-folder one main just loaded.
   */
  async function openWorkspaceFile(filePath: string): Promise<OpenWorkspaceResult> {
    // Same experience-mode gate as openProject.
    if (!useOnboardingStore().requireMode()) return { ok: true, unavailable: [] }
    const lifecycle = useProjectLifecycle()
    const workspaceStore = useWorkspaceStore()

    // Tear down the old project first so no store keeps stale handles when main
    // re-points watchers under it. A cancel at the unsaved-editors prompt is
    // handled, like the mode gate above.
    if (currentProject.value) {
      if (!(await confirmLeaveDirtyEditors())) return { ok: true, unavailable: [] }
      await lifecycle.emitClose()
    }

    const result = await window.api.workspaceOpen(filePath)
    if (!result.ok) {
      // Load failed — main kept the previous workspace intact. Re-adopt it so the
      // renderer isn't left half torn down.
      if (currentProject.value) await lifecycle.emitOpen(currentProject.value)
      return result
    }

    await workspaceStore.refresh()
    const ws = workspaceStore.workspace
    const pm = ws?.folders.find((f) => f.id === ws.pmRootId) ?? null
    const project: Project | null = pm ? { path: pm.path, name: ws!.name } : null

    await window.api.storeSet('activeProject', project?.path ?? null)
    currentProject.value = project
    isFileExplorerOpen.value = true
    if (project) await lifecycle.emitOpen(project)
    await workspaceStore.recordWorkspaceSpace()
    return result
  }

  async function closeProject(): Promise<void> {
    if (!(await confirmLeaveDirtyEditors())) return
    const lifecycle = useProjectLifecycle()
    await lifecycle.emitClose()

    await window.api.projectSetPath(null)
    await useWorkspaceStore().refresh()
    await window.api.storeSet('activeProject', null)
    currentProject.value = null
    isFileExplorerOpen.value = false
    isTerminalPanelOpen.value = false
    terminalFullscreen.value = false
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
