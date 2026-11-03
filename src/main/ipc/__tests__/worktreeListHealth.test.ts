// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

// worktree:list on a repo git refuses (e.g. dubious ownership) answers null and
// reports through repo health once, instead of an IPC error on every project
// open and Retry.

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listError: null as string | null,
  records: [] as Array<{ tag: string }>
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
vi.mock('../../git/WorktreeService', () => ({
  listWorktrees: async () => {
    if (h.listError) throw new Error(h.listError)
    return [{ id: 'wt-1' }]
  }
}))
vi.mock('../../preview/PreviewSessionManager', () => ({}))
vi.mock('../../services/TaskWorktreeService', () => ({}))
vi.mock('../../services/projectState', () => ({
  getActiveRepoPath: () => '/repo',
  getCurrentProjectPath: () => '/repo'
}))
vi.mock('../../diagnostics/mainDiagnostics', () => ({
  getDiagnosticsLog: () => ({ record: (r: { tag: string }) => h.records.push(r) })
}))

import { registerWorktreeHandlers } from '../worktreeHandlers'

const list = (folderPath?: string): Promise<unknown> =>
  h.handlers.get('worktree:list')!({}, folderPath) as Promise<unknown>

describe('worktree:list on an unreadable repo', () => {
  beforeEach(() => {
    h.handlers.clear()
    h.listError = null
    h.records = []
    registerWorktreeHandlers()
  })

  it('lists normally when git can read the repo', async () => {
    await expect(list('/repo')).resolves.toEqual([{ id: 'wt-1' }])
  })

  it('answers null and reports once across repeated opens', async () => {
    h.listError = "fatal: detected dubious ownership in repository at '/other'"
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await expect(list('/other')).resolves.toBeNull()
    await expect(list('/other')).resolves.toBeNull()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(h.records.map((r) => r.tag)).toEqual(['git:repo-unreadable'])
    warn.mockRestore()
  })

  it('falls back to the active repo when no folder is given', async () => {
    h.listError = 'fatal: not a git repository'
    await expect(list()).resolves.toBeNull()
    expect(h.records).toEqual([])
  })
})
