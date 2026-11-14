import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useAppStore } from './app'
import { useGitStore } from './git'
import { useSettingsStore } from './settings'
import { useProjectLifecycle } from '@renderer/composables/useProjectLifecycle'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import type { Project } from '../types'

/** electron-store key: project paths whose "initialize git?" prompt was declined. */
const DECLINED_KEY = 'gitInitDeclined'

/**
 * Forced isolation on non-git projects (WS24-12). With FAFO disallowed every
 * chat runs in a worktree, and worktrees need git. On open, a plain folder gets
 * a one-time offer to initialize. Declining still opens the project, but chat
 * sends stay blocked until git is initialized. Nothing ever silently falls back
 * to running in the project root.
 *
 * Only the project (PM) root is checked: multi-folder workspaces are gated off
 * wherever FAFO is disallowed by default (Lite), and a send into any other
 * non-git folder still fails closed in `resolveStreamCwd`.
 */
export const useProjectGitStore = defineStore('projectGit', () => {
  const appStore = useAppStore()
  const settingsStore = useSettingsStore()

  /** null until checked, or when no project is open. */
  const isRepo = ref<boolean | null>(null)
  const promptOpen = ref(false)
  const initializing = ref(false)
  let lifecycleBound = false

  /** Chat must not send: isolation is required and the project can't provide it. */
  const isolationBlocked = computed(
    () => settingsStore.get('chat.allowFafo') === false && isRepo.value === false
  )

  // The declined list is bookkeeping: a failed read means "not declined" (the
  // prompt shows again) and a failed write is logged, never surfaced as a git
  // failure.
  async function declinedPaths(): Promise<string[]> {
    try {
      const stored = await window.api.storeGet(DECLINED_KEY)
      return Array.isArray(stored) ? (stored as string[]) : []
    } catch (err) {
      console.error('[projectGit] reading declined projects failed:', err)
      return []
    }
  }

  async function setDeclined(paths: string[]): Promise<void> {
    try {
      await window.api.storeSet(DECLINED_KEY, paths)
    } catch (err) {
      console.error('[projectGit] saving declined projects failed:', err)
    }
  }

  async function check(project: Project): Promise<void> {
    promptOpen.value = false
    isRepo.value = null
    try {
      isRepo.value = (await window.api.projectGitState(project.path)).isRepo
    } catch (err) {
      // Unknown is treated as fine: the send-time guard still fails closed.
      console.error('[projectGit] git state check failed:', err)
      return
    }
    if (isolationBlocked.value && !(await declinedPaths()).includes(project.path)) {
      promptOpen.value = true
    }
  }

  /** Initialize git in the open project. Returns whether it succeeded. */
  async function initialize(): Promise<boolean> {
    const project = appStore.currentProject
    if (!project || initializing.value) return false
    initializing.value = true
    try {
      await window.api.projectInitGit(project.path)
    } catch (err) {
      notifyError({
        title: "Couldn't initialize git",
        error: err,
        description: `${errorMessage(err)}. Run \`git init\` in the project folder, then reopen it.`
      })
      return false
    } finally {
      initializing.value = false
    }
    isRepo.value = true
    promptOpen.value = false
    void useGitStore().refresh()
    await setDeclined((await declinedPaths()).filter((p) => p !== project.path))
    return true
  }

  /** "Not now": remember the choice so reopening this project doesn't ask again. */
  async function decline(): Promise<void> {
    promptOpen.value = false
    const project = appStore.currentProject
    if (!project) return
    const declined = await declinedPaths()
    if (!declined.includes(project.path)) await setDeclined([...declined, project.path])
  }

  /** Check the shown project and re-check whenever another is shown. Idempotent. */
  function init(): void {
    if (appStore.currentProject) void check(appStore.currentProject)
    if (lifecycleBound) return
    lifecycleBound = true
    const lifecycle = useProjectLifecycle()
    // Derived from the shown space's folder: re-checked whenever one is shown.
    lifecycle.onSpaceShow(() => {
      if (appStore.currentProject) void check(appStore.currentProject)
    })
    lifecycle.onSpaceLeave(() => {
      isRepo.value = null
      promptOpen.value = false
    })
  }

  return { isRepo, promptOpen, initializing, isolationBlocked, initialize, decline, init }
})
