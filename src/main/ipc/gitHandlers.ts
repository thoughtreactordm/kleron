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
    const result = await getGit().diff(['--name-only', ref])
    return result.trim().split('\n').filter(Boolean)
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
