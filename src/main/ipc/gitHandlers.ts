import { ipcMain } from 'electron'
import { getGit } from '../git/gitService'

export function registerGitHandlers(): void {
  ipcMain.handle('git:status', async () => {
    const g = getGit()
    const status = await g.status()
    return {
      branch: status.current ?? 'HEAD',
      isDirty: !status.isClean()
    }
  })

  ipcMain.handle(
    'git:getFileAtRef',
    async (_e, { ref, filepath }: { ref: string; filepath: string }) => {
      return getGit().show([`${ref}:${filepath}`])
    }
  )

  ipcMain.handle('git:diffNames', async (_e, { ref }: { ref: string }) => {
    const g = getGit()
    const status = await g.status()
    // git diff fails when HEAD doesn't exist (no commits yet) — treat that as empty
    let modified: string[] = []
    try {
      const diffResult = await g.diff(['--name-only', ref])
      modified = diffResult.trim().split('\n').filter(Boolean)
    } catch {
      // no commits / HEAD missing — fall through with empty modified list
    }
    // Include untracked files (new files created by the agent) and staged new files
    const untracked = [...status.not_added, ...status.created]
    return [...new Set([...modified, ...untracked])]
  })

  ipcMain.handle('git:stage', async (_e, { filepath }: { filepath: string }) => {
    await getGit().add(filepath)
  })

  ipcMain.handle('git:unstage', async (_e, { filepath }: { filepath: string }) => {
    await getGit().reset(['HEAD', filepath])
  })

  ipcMain.handle('git:commit', async (_e, { message }: { message: string }) => {
    await getGit().commit(message)
  })

  ipcMain.handle('git:push', async () => {
    await getGit().push()
  })

  ipcMain.handle('git:pull', async () => {
    await getGit().pull()
  })

  ipcMain.handle('git:fetch', async () => {
    await getGit().fetch()
  })

  ipcMain.handle('git:merge', async (_e, { branch }: { branch: string }) => {
    await getGit().merge([branch])
  })

  ipcMain.handle('git:rebase', async (_e, { branch }: { branch: string }) => {
    await getGit().rebase([branch])
  })
}
