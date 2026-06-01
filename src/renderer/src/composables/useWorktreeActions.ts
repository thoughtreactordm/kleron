import { ref, type Ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useGitStore } from '@renderer/stores/git'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import type { WorktreeInfo } from '@renderer/types/worktree'

/**
 * Worktree operations (Preview / Review / Merge / Discard) for a single
 * worktree, reusable wherever a worktree surfaces — the Agents panel run cards
 * (C4) being the first consumer.
 *
 * The logic is the worktree-operations layer that previously lived only inside
 * `Timeline.vue` (the "operations layer dead" finding). It is intentionally
 * free of any `timeline` store coupling: Timeline's `activeWorktreeFilter` is a
 * Timeline-UI concern, not a worktree operation, so it is dropped here. Keeping
 * this composable timeline-free is also what lets card C5 delete `Timeline.vue`
 * and `stores/timeline.ts` without disturbing worktree operations.
 *
 * The discard confirmation dialog state is owned per-consumer (each caller
 * renders its own `WorktreeDiscardDialog`); only one is ever open at a time
 * since a Delete click targets a single run's worktree.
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

  // ── Discard confirmation dialog ──────────────────────────────────────────
  const discardDialogOpen = ref(false)
  const discardTarget = ref<WorktreeInfo | null>(null)

  /** Preview: install deps + run the worktree's `dev` script in a terminal. */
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
          icon: 'i-lucide-alert-triangle'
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
      toast.add({
        title: 'Could not start dev server',
        description: err instanceof Error ? err.message : 'Failed to read package.json',
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
    }
  }

  /** Review: load the worktree's diff into the review store. */
  async function reviewWorktree(wt: WorktreeInfo): Promise<void> {
    try {
      const diff = await window.api.worktreeGetDiff(wt.branch, wt.path)
      if (diff.files.length === 0) {
        toast.add({
          title: 'No changes',
          description: 'This worktree has no file changes to review.',
          color: 'neutral',
          icon: 'i-lucide-info'
        })
        return
      }

      // Use HEAD as the original (merge-base for worktree branches). For modified
      // content: read from the worktree filesystem first (captures committed AND
      // uncommitted changes), fall back to the branch ref only if absent on disk.
      reviewStore.markAllReviewed()
      await Promise.all(
        diff.files.map(async (filepath) => {
          const originalContent = await window.api.gitGetFileAtRef('HEAD', filepath).catch(() => '')

          const worktreeFilePath = wt.path.replace(/\\/g, '/') + '/' + filepath
          let modifiedContent = await window.api.fsReadFile(worktreeFilePath).catch(() => '')
          if (!modifiedContent) {
            modifiedContent = await window.api.gitGetFileAtRef(wt.branch, filepath).catch(() => '')
          }

          reviewStore.openDiff({
            filepath,
            title: filepath.split(/[/\\]/).pop()!,
            language: languageFromExt(filepath),
            originalContent,
            modifiedContent
          })
        })
      )

      if (reviewStore.tabs.length > 0) {
        reviewStore.setActive(reviewStore.tabs[0].id)
      }
    } catch (err) {
      toast.add({
        title: 'Review failed',
        description: err instanceof Error ? err.message : 'Could not load worktree diff.',
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
    }
  }

  /** Merge: merge the worktree branch into the base, then clean it up. */
  async function mergeWorktree(wt: WorktreeInfo): Promise<void> {
    try {
      const result = await window.api.worktreeMerge(wt.branch, wt.path)
      if (result.success && result.merged) {
        await window.api.worktreeDiscard(wt.path, wt.branch)
        worktreesStore.remove(wt.id)
        gitStore.refresh()
        toast.add({
          title: 'Worktree merged and cleaned up',
          color: 'success',
          icon: 'i-lucide-check'
        })
      } else if (result.success && !result.merged) {
        // No changes — auto-clean the worktree.
        await window.api.worktreeDiscard(wt.path, wt.branch)
        worktreesStore.remove(wt.id)
        toast.add({
          title: 'No changes to merge',
          description: result.error || 'Worktree cleaned up automatically.',
          color: 'neutral',
          icon: 'i-lucide-info'
        })
      } else {
        toast.add({
          title: 'Merge conflicts detected',
          description:
            result.error || 'Resolve conflicts manually in the terminal, then merge again.',
          color: 'warning',
          icon: 'i-lucide-alert-triangle',
          actions: [
            {
              label: 'Open Terminal',
              onClick: () => focusTerminal(wt.terminalId)
            }
          ]
        })
      }
    } catch (err) {
      toast.add({
        title: 'Merge failed',
        description: err instanceof Error ? err.message : 'Unknown error',
        color: 'error',
        icon: 'i-lucide-x-circle'
      })
    }
  }

  function focusTerminal(terminalId: string): void {
    if (!terminalId || !terminalStore.allTabs.some((t) => t.id === terminalId)) return
    if (!appStore.isTerminalPanelOpen) appStore.toggleTerminalPanel()
    terminalStore.setActive(terminalId)
  }

  /** Open the discard confirmation dialog for a worktree. */
  function openDiscardDialog(wt: WorktreeInfo): void {
    discardTarget.value = wt
    discardDialogOpen.value = true
  }

  /** Confirm discard: removes the worktree dir + branch in the background. */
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
        worktreesStore.remove(wt.id)
        gitStore.refresh()
        toast.add({ title: 'Worktree discarded', color: 'neutral', icon: 'i-lucide-trash-2' })
      } catch (err) {
        worktreesStore.updateStatus(wt.id, previousStatus)
        toast.add({
          title: 'Discard failed',
          description:
            err instanceof Error
              ? err.message
              : 'Could not remove worktree automatically — remove manually via terminal.',
          color: 'error',
          icon: 'i-lucide-x-circle'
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
