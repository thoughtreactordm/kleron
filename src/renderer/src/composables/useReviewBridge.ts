import { useAppStore } from '@renderer/stores/app'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useTimelineStore } from '@renderer/stores/timeline'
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

  async function handleTerminalExit(terminalId: string): Promise<void> {
    let changedFiles: string[]
    try {
      changedFiles = await window.api.gitDiffNames('HEAD')
    } catch (err) {
      console.error('[useReviewBridge] gitDiffNames failed:', err)
      return
    }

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

  const unsubscribe = window.api.onTerminalExit(({ id }) => handleTerminalExit(id))

  return { unsubscribe }
}
