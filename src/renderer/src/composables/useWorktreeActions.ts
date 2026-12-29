import { ref, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useGitStore } from '@renderer/stores/git'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import type { WorktreeInfo } from '@renderer/types/worktree'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyWorktreeKept } from '@renderer/utils/notifyWorktreeKept'
import { loadReviewSides, notifyLeftOutOfReview } from '@renderer/utils/readWorkingTreeSide'

/**
 * Worktree operations (Preview, Review, Merge, Discard) for one worktree, free of panel-UI state.
 * Each consumer renders its own WorktreeDiscardDialog; only one is open at a time, since a Delete
 * click targets a single run's worktree.
 */
interface WorktreeActions {
  discardDialogOpen: Ref<boolean>
  discardTarget: Ref<WorktreeInfo | null>
  previewWorktree: (wt: WorktreeInfo) => Promise<void>
  reviewWorktree: (wt: WorktreeInfo) => Promise<void>
  mergeWorktree: (wt: WorktreeInfo) => Promise<void>
  openDiscardDialog: (wt: WorktreeInfo) => void
  confirmDiscard: () => void
  cancelDiscard: () => void
}

export function useWorktreeActions(): WorktreeActions {
  const appStore = useAppStore()
  const settingsStore = useSettingsStore()
  const reviewStore = useReviewStore()
  const terminalStore = useTerminalStore()
  const worktreesStore = useWorktreesStore()
  const gitStore = useGitStore()
  const toast = useToast()

  const discardDialogOpen = ref(false)
  const discardTarget = ref<WorktreeInfo | null>(null)

  async function previewWorktree(wt: WorktreeInfo): Promise<void> {
    try {
      const pkgPath = wt.path.replace(/\\/g, '/') + '/package.json'
      const raw = await window.api.fsReadFile(pkgPath)
      const pkg = JSON.parse(raw)
      const devScript = pkg.scripts?.dev
      if (!devScript) {
        toast.add({
          title: 'No dev script found',
          description: 'package.json does not contain a "dev" script.',
          color: 'warning',
          icon: 'i-tabler-alert-triangle'
        })
        return
      }

      if (!appStore.isTerminalPanelOpen) appStore.toggleTerminalPanel()
      // PowerShell 5.1 doesn't support `&&`, so use an explicit exit-code check there.
      const shellSetting = settingsStore.get('terminal.defaultShell')
      if (terminalStore.shells.length === 0) await terminalStore.loadShells()
      const resolvedShell = terminalStore.resolveShellInfo(shellSetting)
      const command =
        resolvedShell.dialect === 'powershell'
          ? `npm install; if ($LASTEXITCODE -eq 0) { npm run dev }`
          : `npm install && npm run dev`
      terminalStore.openTab({
        cwd: wt.path,
        shell: shellSetting,
        command
      })
    } catch (err) {
      notifyError({
        title: 'Dev server failed to start',
        error: err,
        description: err instanceof Error ? undefined : "Couldn't read package.json."
      })
    }
  }

  async function reviewWorktree(wt: WorktreeInfo): Promise<void> {
    try {
      const diff = await window.api.worktreeGetDiff(wt.branch, wt.path)
      if (diff.files.length === 0) {
        toast.add({
          title: 'No changes',
          description: 'This worktree has no file changes to review.',
          color: 'neutral',
          icon: 'i-tabler-info-circle'
        })
        return
      }

      // Use HEAD as the original (merge-base for worktree branches). For modified
      // content: read from the worktree filesystem first (captures committed AND
      // uncommitted changes), fall back to the branch ref only if absent on disk.
      reviewStore.markAllReviewed()
      // One file at a time: each read is decoded whole in the main process. A
      // disk read failure rejects into the "Review failed" toast below.
      const wtRoot = wt.path.replace(/\\/g, '/')
      let leftOut = 0
      let firstTabId: string | null = null
      for (const filepath of diff.files) {
        const absPath = wtRoot + '/' + filepath
        const sides = await loadReviewSides({
          absPath,
          filepath,
          baseRef: 'HEAD',
          fallbackRef: wt.branch
        })
        if (!sides) {
          leftOut++
          continue
        }
        const tabId = reviewStore.openDiff({
          // Apply writes here, and a relative path would resolve to the main checkout.
          filepath: absPath,
          title: filepath.split(/[/\\]/).pop()!,
          language: languageFromExt(filepath),
          ...sides
        })
        firstTabId ??= tabId
      }
      notifyLeftOutOfReview(leftOut)

      if (firstTabId) reviewStore.setActive(firstTabId)
    } catch (err) {
      notifyError({
        title: 'Review failed',
        error: err,
        description: err instanceof Error ? undefined : "Couldn't load the worktree diff."
      })
    }
  }

  async function mergeWorktree(wt: WorktreeInfo): Promise<void> {
    try {
      const result = await window.api.worktreeMerge(wt.branch, wt.path)
      if (result.success) {
        // Main cleans up without forcing, so a worktree that gained work since is still there.
        if (result.kept) void worktreesStore.refreshChanges(wt)
        else worktreesStore.forget(wt)
        if (result.merged) gitStore.refresh()
        if (result.kept) {
          notifyWorktreeKept(
            result.merged
              ? 'Merged, but the worktree was kept'
              : 'Nothing merged, and the worktree was kept',
            result.kept,
            'Merge again to bring them over, or discard the worktree.'
          )
        } else if (result.merged) {
          toast.add({
            title: 'Worktree merged and cleaned up',
            color: 'success',
            icon: 'i-tabler-check'
          })
        } else {
          toast.add({
            title: 'No changes to merge',
            description: result.error || 'Worktree cleaned up automatically.',
            color: 'neutral',
            icon: 'i-tabler-info-circle'
          })
        }
      } else if (!result.conflict) {
        notifyError({ title: 'Merge failed', description: result.error })
      } else {
        toast.add({
          title: 'Merge conflicts detected',
          description:
            result.error || 'Resolve conflicts manually in the terminal, then merge again.',
          color: 'warning',
          icon: 'i-tabler-alert-triangle',
          actions: [
            {
              label: 'Open Terminal',
              onClick: () => focusTerminal(wt.terminalId)
            }
          ]
        })
      }
    } catch (err) {
      notifyError({ title: 'Merge failed', error: err })
    }
  }

  function focusTerminal(terminalId: string): void {
    if (!terminalId || !terminalStore.allTabs.some((t) => t.id === terminalId)) return
    if (!appStore.isTerminalPanelOpen) appStore.toggleTerminalPanel()
    terminalStore.setActive(terminalId)
    useLayoutStore().ensurePanel(terminalStore.activeGroupId ?? 'terminal')
  }

  function openDiscardDialog(wt: WorktreeInfo): void {
    discardTarget.value = wt
    discardDialogOpen.value = true
  }

  function confirmDiscard(): void {
    if (!discardTarget.value) return
    const wt = discardTarget.value
    // Close immediately and mark discarding so the user gets feedback while the
    // (potentially slow) cleanup runs — deleting node_modules can take seconds.
    discardDialogOpen.value = false
    discardTarget.value = null
    const previousStatus = wt.status
    worktreesStore.updateStatus(wt.id, 'discarding')

    void (async () => {
      try {
        await window.api.worktreeDiscard(wt.path, wt.branch)
        worktreesStore.forget(wt)
        gitStore.refresh()
        toast.add({ title: 'Worktree discarded', color: 'neutral', icon: 'i-tabler-trash' })
      } catch (err) {
        worktreesStore.updateStatus(wt.id, previousStatus)
        notifyError({
          title: 'Discard failed',
          error: err,
          description:
            err instanceof Error
              ? undefined
              : "Couldn't remove the worktree automatically. Remove it from a terminal."
        })
      }
    })()
  }

  function cancelDiscard(): void {
    discardDialogOpen.value = false
    discardTarget.value = null
  }

  return {
    discardDialogOpen,
    discardTarget,
    previewWorktree,
    reviewWorktree,
    mergeWorktree,
    openDiscardDialog,
    confirmDiscard,
    cancelDiscard
  }
}
