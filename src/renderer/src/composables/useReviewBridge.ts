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

  // Dedup: prevent double-firing when both the store watcher and terminal:exit IPC
  // fire for the same session.
  const handledIds = new Set<string>()

  // Capture the HEAD sha at the moment each agent tab opens, so we can diff
  // against the pre-agent state even if the agent committed its own changes.
  const initialRefs = new Map<string, string>()

  async function handleTerminalExit(terminalId: string): Promise<void> {
    console.log('[useReviewBridge] handleTerminalExit called, id:', terminalId, 'alreadyHandled:', handledIds.has(terminalId))
    if (handledIds.has(terminalId)) return
    handledIds.add(terminalId)

    const ref = initialRefs.get(terminalId) ?? 'HEAD'
    initialRefs.delete(terminalId)
    console.log('[useReviewBridge] using ref:', ref, 'initialRefs had it:', ref !== 'HEAD')

    let changedFiles: string[]
    try {
      changedFiles = await window.api.gitDiffNames(ref)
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
          window.api.gitGetFileAtRef(ref, filepath).catch(() => ''),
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

  // Watch terminal tabs. On new agent tab: capture HEAD sha. On removed agent tab:
  // trigger the review bridge immediately (before terminal:exit fires asynchronously).
  const stopWatcher = watch(
    () => terminalStore.tabs.map((t) => ({ id: t.id, agentId: t.agentId })),
    (tabs, prevTabs) => {
      console.log('[useReviewBridge] watcher fired, tabs:', tabs.length, 'prevTabs:', prevTabs?.length)
      // Detect newly added agent tabs — capture HEAD sha immediately
      for (const tab of tabs) {
        if (tab.agentId && !initialRefs.has(tab.id) && !handledIds.has(tab.id)) {
          console.log('[useReviewBridge] new agent tab detected, capturing sha for:', tab.id)
          window.api
            .gitHeadSha()
            .then((sha) => {
              console.log('[useReviewBridge] gitHeadSha resolved:', sha, 'for tab:', tab.id)
              if (sha) initialRefs.set(tab.id, sha)
            })
            .catch((err) => {
              console.error('[useReviewBridge] gitHeadSha failed:', err)
            })
        }
      }

      // Detect removed agent tabs — trigger review
      if (prevTabs) {
        for (const prev of prevTabs) {
          if (prev.agentId && !tabs.some((t) => t.id === prev.id)) {
            console.log('[useReviewBridge] agent tab removed, triggering review for:', prev.id)
            handleTerminalExit(prev.id)
          }
        }
      }
    }
  )

  // Secondary trigger: natural PTY exit (user typed `exit` in shell, or PTY self-terminated).
  // handledIds deduplicates with the store watcher above.
  const unsubscribeIpc = window.api.onTerminalExit(({ id }) => handleTerminalExit(id))

  function unsubscribe(): void {
    unsubscribeIpc()
    stopWatcher()
  }

  return { unsubscribe }
}
