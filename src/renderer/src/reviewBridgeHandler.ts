/**
 * Review bridge logic — invoked when an agent terminal exits.
 * Extracted so the terminal store can call it directly, ensuring reliable triggering.
 */
import { useRouter } from 'vue-router'
import { useAppStore } from './stores/app'
import { useReviewStore } from './stores/reviewStore'
import { useTimelineStore } from './stores/timeline'
import { useTerminalStore } from './stores/terminal'
import { languageFromExt } from './utils/languageFromExt'

const handledIds = new Set<string>()

function toAbsolutePath(projectPath: string, relativePath: string): string {
  const sep = projectPath.includes('\\') ? '\\' : '/'
  return projectPath + sep + relativePath.split('/').join(sep)
}

export async function handleAgentTerminalExit(terminalId: string): Promise<void> {
  const timelineStore = useTimelineStore()
  if (timelineStore.events.some((e) => e.type === 'review:ready' && e.terminalId === terminalId)) {
    return
  }
  if (handledIds.has(terminalId)) return
  handledIds.add(terminalId)

  const terminalStore = useTerminalStore()
  const appStore = useAppStore()
  const reviewStore = useReviewStore()

  const tab = terminalStore.allTabs.find((t) => t.id === terminalId)
  const ref = tab?.baselineSha ?? 'HEAD'
  const baselineFiles = new Set(tab?.untrackedBaseline ?? [])

  let changedFiles: string[]
  try {
    changedFiles = await window.api.gitDiffNames(ref)
  } catch {
    handledIds.delete(terminalId)
    return
  }

  changedFiles = changedFiles.filter((f) => !baselineFiles.has(f))
  if (changedFiles.length === 0) {
    handledIds.delete(terminalId)
    return
  }

  const projectPath = appStore.currentProject?.path ?? tab?.cwd ?? ''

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

  const firstTabId = reviewStore.tabs[0]?.id ?? null
  timelineStore.addEvent({
    type: 'review:ready',
    terminalId,
    message: `Agent changed ${changedFiles.length} file(s) — ready for review`,
    fileCount: changedFiles.length,
    firstTabId
  })

  const router = useRouter()
  router.push('/review')
  if (firstTabId) reviewStore.setActive(firstTabId)
}
