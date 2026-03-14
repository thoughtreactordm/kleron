import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTimelineStore } from '@renderer/stores/timeline'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import { join } from 'path-browserify'

export function useReviewBridge(): { unsubscribe: () => void } {
  const appStore = useAppStore()
  const reviewStore = useReviewStore()
  const timelineStore = useTimelineStore()

  async function handleTerminalExit(terminalId: string): Promise<void> {
    let changedFiles: string[]
    try {
      changedFiles = await window.api.gitDiffNames('HEAD')
    } catch {
      return // not a git repo or git not initialized
    }

    if (changedFiles.length === 0) return

    const projectPath = appStore.currentProject?.path ?? ''

    await Promise.all(
      changedFiles.map(async (filepath) => {
        const absolutePath = projectPath ? join(projectPath, filepath) : filepath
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

  const unsubscribe = window.api.onTerminalExit(({ id }) => handleTerminalExit(id))

  return { unsubscribe }
}
