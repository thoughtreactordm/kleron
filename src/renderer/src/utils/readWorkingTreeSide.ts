/**
 * The working-tree side of a diff (WS26-4). A missing file is expected here (a
 * file the change deleted, or one removed since git status ran), so it reads as
 * '' and the diff shows it as emptied. Any other failure, such as no permission
 * or a path outside the workspace, rejects with main's readable message: report
 * it, don't diff against a blank file the user never emptied.
 */
export async function readWorkingTreeSide(absPath: string): Promise<string> {
  return (await window.api.fsReadFileIfExists(absPath)) ?? ''
}

// Unattended loads: the review queue, an agent's exit review and a worktree
// review all read files nobody asked to open. Main refuses anything over
// MAX_REVIEW_FILE_BYTES, so these return null for it: the file is left out of
// the review, and its content is never read into a string.

/**
 * {@link readWorkingTreeSide} capped at MAX_REVIEW_FILE_BYTES: null for a file
 * over the cap, '' for a missing one, a rejection for any other failure.
 */
export async function readForReviewQueue(absPath: string): Promise<string | null> {
  const read = await window.api.fsReadFileCapped(absPath)
  if (read.status === 'too-large') return null
  return read.status === 'ok' ? read.content : ''
}

/**
 * A file's content at `ref` capped at MAX_REVIEW_FILE_BYTES: null for a blob
 * over the cap, '' when there is no version at the ref (or git can't answer).
 */
export async function gitFileForReviewQueue(ref: string, filepath: string): Promise<string | null> {
  try {
    const read = await window.api.gitGetFileAtRefCapped(ref, filepath)
    return read.status === 'ok' ? read.content : null
  } catch {
    return ''
  }
}

/**
 * Both sides of one file's diff for an unattended review, loaded one after the
 * other and the disk side first so a file over the cap on either side never
 * loads the rest. Null when either side is over the cap. A file missing or
 * empty on disk reads from `fallbackRef` when given (a worktree's branch).
 * Rejects when the disk read fails; the caller decides how to report it.
 */
export async function loadReviewSides(opts: {
  absPath: string
  filepath: string
  baseRef: string
  fallbackRef?: string
}): Promise<{ originalContent: string; modifiedContent: string } | null> {
  let modifiedContent = await readForReviewQueue(opts.absPath)
  if (modifiedContent === null) return null
  if (!modifiedContent && opts.fallbackRef) {
    modifiedContent = await gitFileForReviewQueue(opts.fallbackRef, opts.filepath)
    if (modifiedContent === null) return null
  }
  const originalContent = await gitFileForReviewQueue(opts.baseRef, opts.filepath)
  if (originalContent === null) return null
  return { originalContent, modifiedContent }
}

/** One neutral toast for a review that skipped `count` files over the cap. */
export function notifyLeftOutForSize(count: number): void {
  if (count === 0) return
  try {
    useToast().add({
      title: `${count} ${count === 1 ? 'file' : 'files'} left out of the review`,
      description: 'Files over 10 MB are not loaded into a review. Open one by hand to diff it.',
      color: 'neutral',
      icon: 'i-lucide-info'
    })
  } catch {
    console.warn(`[review] ${count} file(s) over the review size cap were left out`)
  }
}
