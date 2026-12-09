/**
 * Review bridge logic — invoked when an agent terminal exits.
 * Extracted so the terminal store can call it directly, ensuring reliable triggering.
 */
import { useAppStore } from './stores/app'
import { useReviewStore } from './stores/reviewStore'
import { useTerminalStore } from './stores/terminal'
import { useWorktreesStore } from './stores/worktrees'
import { languageFromExt } from './utils/languageFromExt'
import { notifyError } from './utils/notifyError'
import { readForReviewQueue } from './utils/readWorkingTreeSide'

const handledIds = new Set<string>()

/**
 * The working-tree side of `filepath`, or null after reporting a read that
 * failed for a reason other than the file being gone (WS26-4). A null result
 * leaves the file out of the review rather than diffing it against a blank.
 */
async function readForReview(absPath: string, filepath: string): Promise<string | null> {
  try {
    // Null too for a file too large to diff (a binary, a big log): left out quietly.
    return await readForReviewQueue(absPath)
  } catch (err) {
    notifyError({
      title: `Couldn't load ${filepath} for review`,
      error: err,
      icon: 'i-lucide-file-x'
    })
    return null
  }
}

function toAbsolutePath(projectPath: string, relativePath: string): string {
  const sep = projectPath.includes('\\') ? '\\' : '/'
  return projectPath + sep + relativePath.split('/').join(sep)
}

export async function handleAgentTerminalExit(terminalId: string): Promise<void> {
  if (handledIds.has(terminalId)) return
  handledIds.add(terminalId)

  const terminalStore = useTerminalStore()
  const appStore = useAppStore()
  const reviewStore = useReviewStore()
  const worktreesStore = useWorktreesStore()

  const tab = terminalStore.allTabs.find((t) => t.id === terminalId)

  // When the agent ran in a worktree, use the worktree-aware diff path
  // which correctly compares the worktree branch against its merge base.
  if (tab?.worktreeId) {
    const wt = worktreesStore.byId(tab.worktreeId)
    if (wt) {
      try {
        const diff = await window.api.worktreeGetDiff(wt.branch, wt.path)
        if (diff.files.length === 0) {
          handledIds.delete(terminalId)
          return
        }

        reviewStore.markAllReviewed()
        await Promise.all(
          diff.files.map(async (filepath) => {
            const originalContent = await window.api
              .gitGetFileAtRef('HEAD', filepath)
              .catch(() => '')
            const worktreeFilePath = wt.path.replace(/\\/g, '/') + '/' + filepath
            let modifiedContent = await readForReview(worktreeFilePath, filepath)
            if (modifiedContent === null) return
            if (!modifiedContent) {
              modifiedContent = await window.api
                .gitGetFileAtRef(wt.branch, filepath)
                .catch(() => '')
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

        const firstTabId = reviewStore.tabs[0]?.id ?? null
        if (firstTabId) reviewStore.setActive(firstTabId)
        return
      } catch {
        // Worktree diff failed — fall through to main repo diff
      }
    }
  }

  // Main repo diff path (non-worktree agents)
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
        readForReview(absolutePath, filepath)
      ])
      if (modifiedContent === null) return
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
  if (firstTabId) reviewStore.setActive(firstTabId)
}
