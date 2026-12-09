import { MAX_REVIEW_FILE_BYTES } from '@shared/fileOps'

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

/**
 * {@link readWorkingTreeSide} for a read the user did not ask for (queueing every
 * changed file for review). Null for a file over {@link MAX_REVIEW_FILE_BYTES}:
 * it is left out of the review, and nothing is read.
 */
export async function readForReviewQueue(absPath: string): Promise<string | null> {
  const { size } = await window.api.fsExists(absPath)
  if (size !== undefined && size > MAX_REVIEW_FILE_BYTES) return null
  return readWorkingTreeSide(absPath)
}
