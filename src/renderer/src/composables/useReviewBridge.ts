import { watch } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTimelineStore } from '@renderer/stores/timeline'
import { useTerminalStore } from '@renderer/stores/terminal'
import { languageFromExt } from '@renderer/utils/languageFromExt'

/** Build an absolute path using the same separator as the project path (Windows-safe). */
function toAbsolutePath(projectPath: string, relativePath: string): string {
  const sep = projectPath.includes('\\') ? '\\' : '/'
  return projectPath + sep + relativePath.split('/').join(sep)
}

export function useReviewBridge(): { unsubscribe: () => void } {
  const appStore = useAppStore()
  const reviewStore = useReviewStore()
  const timelineStore = useTimelineStore()
  const terminalStore = useTerminalStore()

  // Dedup: track terminal IDs already handled so we don't fire twice when
  // both the store watcher AND the terminal:exit IPC event fire for the same tab.
  const handledIds = new Set<string>()

  async function handleTerminalExit(terminalId: string): Promise<void> {
    if (handledIds.has(terminalId)) return
    handledIds.add(terminalId)

    let changedFiles: string[]
    try {
      changedFiles = await window.api.gitDiffNames('HEAD')
    } catch (err) {
      console.error('[useReviewBridge] gitDiffNames failed:', err)
      return
    }

    console.log('[useReviewBridge] changedFiles:', changedFiles)
    if (changedFiles.length === 0) return

    const projectPath = appStore.currentProject?.path ?? ''

    await Promise.all(
      changedFiles.map(async (filepath) => {
        const absolutePath = projectPath ? toAbsolutePath(projectPath, filepath) : filepath
        const [originalContent, modifiedContent] = await Promise.all([
          window.api.gitGetFileAtRef('HEAD', filepath).catch(() => ''),
          window.api.fsReadFile(absolutePath).catch(() => '')
        ])
        reviewStore.openDiff({
          filepath: absolutePath,
          title: filepath.split(/[/\\]/).pop()!,
          language: languageFromExt(filepath),
          originalContent,
          modifiedContent
        })
      })
    )

    timelineStore.addEvent({
      type: 'review:ready',
      terminalId,
      message: `Agent changed ${changedFiles.length} file(s) — ready for review`,
      fileCount: changedFiles.length,
      firstTabId: reviewStore.tabs[0]?.id ?? null
    })
  }

  // PRIMARY TRIGGER: watch for agent tabs disappearing from the store.
  //
  // In the kickoff flow the PTY runs a persistent shell (pwsh/bash). When the
  // agent command finishes the shell stays alive, so terminal:exit never fires
  // until the user closes the tab. closeTab() removes the tab from the store
  // *before* the async terminalKill IPC resolves, so by the time terminal:exit
  // arrives the tab is already gone. Watching the store gives us an immediate,
  // reliable trigger the moment the user closes an agent tab.
  const stopWatcher = watch(
    () => terminalStore.tabs.map((t) => ({ id: t.id, agentId: t.agentId })),
    (tabs, prevTabs) => {
      if (!prevTabs) return
      for (const prev of prevTabs) {
        if (prev.agentId && !tabs.some((t) => t.id === prev.id)) {
          handleTerminalExit(prev.id)
        }
      }
    }
  )

  // SECONDARY TRIGGER: terminal:exit IPC event for cases where the PTY exits
  // naturally (e.g. user types `exit` in the shell, or the process self-terminates).
  // handledIds deduplicates with the watcher above.
  const unsubscribeIpc = window.api.onTerminalExit(({ id }) => handleTerminalExit(id))

  function unsubscribe(): void {
    unsubscribeIpc()
    stopWatcher()
  }

  return { unsubscribe }
}
