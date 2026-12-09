import * as git from '../git/gitService'
import { handleIpc } from './typedIpc'

/**
 * The `git:*` channels. Each adapts the IPC payload onto an operation in
 * git/gitService.ts, which owns the git logic (status parsing, ref safety,
 * the panel's one-status summary, the diff card's patches).
 */
export function registerGitHandlers(): void {
  handleIpc('git:status', () => git.probeStatus())
  handleIpc('git:getFileAtRef', (_e, { ref, filepath }: { ref: string; filepath: string }) =>
    git.fileAtRef(ref, filepath)
  )
  handleIpc('git:getFileAtRefCapped', (_e, { ref, filepath }: { ref: string; filepath: string }) =>
    git.fileAtRefCapped(ref, filepath)
  )
  handleIpc('git:headSha', () => git.headSha())
  handleIpc('git:diffNames', (_e, { ref }: { ref: string }) => git.diffNames(ref))
  handleIpc('git:stage', (_e, { filepath }: { filepath: string }) => git.stagePath(filepath))
  // Stage an absolute path in its owning repo (DiffTab Apply). A no-op outside a repo.
  handleIpc('git:stageOwnedFile', (_e, { filepath }: { filepath: string }) =>
    git.stageOwnedFile(filepath)
  )
  handleIpc('git:unstage', (_e, { filepath }: { filepath: string }) => git.unstagePath(filepath))
  handleIpc('git:commit', (_e, { message }: { message: string }) => git.commit(message))
  handleIpc('git:amendCommit', (_e, { message }: { message?: string }) => git.amendCommit(message))
  handleIpc('git:push', () => git.push())
  handleIpc('git:pull', () => git.pull())
  handleIpc('git:fetch', () => git.fetch())
  handleIpc('git:merge', (_e, { branch }: { branch: string }) => git.merge(branch))
  handleIpc('git:rebase', (_e, { branch }: { branch: string }) => git.rebase(branch))
  handleIpc('git:graphLog', (_e, opts) => git.graphLog(opts))
  handleIpc('git:log', (_e, { maxCount }: { maxCount?: number } = {}) => git.recentLog(maxCount))
  handleIpc('git:remoteUrl', () => git.remoteUrl())
  handleIpc('git:fileStatuses', () => git.fileStatuses())
  handleIpc('git:statusesForRoots', (_e, roots: string[]) => git.statusesForRoots(roots))
  handleIpc('git:branchesForRoots', (_e, roots: string[]) => git.branchesForRoots(roots))
  handleIpc('git:branches', () => git.listBranches())
  handleIpc(
    'git:createBranch',
    (
      _e,
      { name, checkout, folderPath }: { name: string; checkout?: boolean; folderPath?: string }
    ) => git.createBranch(name, checkout, folderPath)
  )
  handleIpc('git:checkoutBranch', (_e, { name }: { name: string }) => git.checkoutBranch(name))
  handleIpc('git:panelStatus', () => git.panelStatus())
  handleIpc('git:stagedDiff', () => git.stagedDiff())
  handleIpc('git:diffPatch', (_e, args: { ref: string; cwd?: string; exclude?: string[] }) =>
    git.diffPatch(args)
  )
  handleIpc('git:stash', () => git.stash())
  handleIpc('git:stashPop', () => git.stashPop())
  handleIpc('git:discardAll', () => git.discardAll())
  handleIpc('git:discardFile', (_e, { filepath }: { filepath: string }) =>
    git.discardFile(filepath)
  )
}
