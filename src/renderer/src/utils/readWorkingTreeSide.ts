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
