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
import { loadReviewSides, notifyLeftOutOfReview } from './utils/readWorkingTreeSide'

const handledIds = new Set<string>()

/**
 * Both sides of `filepath`, 'too-large' when either is binary or over the review cap, or
 * null after reporting a read that failed for another reason (WS26-4). Either
 * non-result leaves the file out of the review rather than diffing it against a
 * blank.
 */
async function loadSides(
  opts: Parameters<typeof loadReviewSides>[0]
): Promise<Awaited<ReturnType<typeof loadReviewSides>> | 'too-large'> {
  try {
    return (await loadReviewSides(opts)) ?? 'too-large'
  } catch (err) {
    notifyError({
      title: `Couldn't load ${opts.filepath} for review`,
      error: err,
      icon: 'i-lucide-file-x'
    })
    return null
  }
}

/**
 * Queue each file for review, one at a time (a read decodes the whole file in
 * the main process), then surface the first tab. `diffPath` is the path the tab
 * is keyed on; `absPath` is where the working-tree side is read from.
 */
async function queueFilesForReview(
  files: { filepath: string; diffPath: string; absPath: string }[],
  baseRef: string,
  fallbackRef?: string
): Promise<void> {
  const reviewStore = useReviewStore()
  let leftOut = 0
  for (const { filepath, diffPath, absPath } of files) {
    const sides = await loadSides({ absPath, filepath, baseRef, fallbackRef })
    if (sides === 'too-large') leftOut++
    if (!sides || sides === 'too-large') continue
    reviewStore.openDiff({
      filepath: diffPath,
      title: filepath.split(/[/\\]/).pop()!,
      language: languageFromExt(filepath),
      ...sides
    })
  }
  notifyLeftOutOfReview(leftOut)

  const firstTabId = reviewStore.tabs[0]?.id ?? null
  if (firstTabId) reviewStore.setActive(firstTabId)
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
        const wtRoot = wt.path.replace(/\\/g, '/')
        await queueFilesForReview(
          diff.files.map((filepath) => ({
            filepath,
            diffPath: filepath,
            absPath: wtRoot + '/' + filepath
          })),
          'HEAD',
          wt.branch
        )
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

  await queueFilesForReview(
    changedFiles.map((filepath) => {
      const absolutePath = projectPath ? toAbsolutePath(projectPath, filepath) : filepath
      return { filepath, diffPath: absolutePath, absPath: absolutePath }
    }),
    ref
  )
}
