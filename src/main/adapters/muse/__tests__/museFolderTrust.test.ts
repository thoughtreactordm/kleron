import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  museFolderToTrust,
  trustMuseFolder,
  untrustMuseFolder,
  type MuseFolderTrustDeps
} from '../museFolderTrust'
import { cleanMuseFolderPath, type MuseTrustDecisions } from '../museTrust'

let trusted: string[]
let decisions: MuseTrustDecisions
let busy: boolean
let folder: string | null
const restartIdle = vi.fn<MuseFolderTrustDeps['restartIdle']>()
const deps: MuseFolderTrustDeps = {
  folderOf: () => folder,
  projectOf: async (cwd) => (cwd.startsWith('/wt/') ? '/work/app' : cleanMuseFolderPath(cwd)),
  decisions: () => decisions,
  trusted: () => trusted,
  save: (folders) => void (trusted = folders),
  isBusy: () => busy,
  restartIdle
}
const trust = (shownFolder = '/work/app'): ReturnType<typeof trustMuseFolder> =>
  trustMuseFolder({ conversationId: 'c1', shownFolder }, deps)

beforeEach(() => {
  trusted = []
  decisions = new Map()
  busy = false
  folder = '/work/app/'
  restartIdle.mockClear()
})

describe('trustMuseFolder', () => {
  it("saves the chat's own folder and restarts every idle chat", async () => {
    expect(await trust()).toEqual({ ok: true, folder: '/work/app' })
    expect(trusted).toEqual(['/work/app'])
    expect(restartIdle.mock.calls[0][0]('/wt/other')).toBe(true)
  })

  it('saves the project of a chat that runs in a worktree', async () => {
    folder = '/wt/one'
    expect(await museFolderToTrust('c1', deps)).toEqual({ ok: true, folder: '/work/app' })
    expect(await trust()).toEqual({ ok: true, folder: '/work/app' })
    expect(trusted).toEqual(['/work/app'])
  })

  it('keeps to a refusal of the project when the chat runs in a worktree', async () => {
    folder = '/wt/one'
    decisions = new Map([['/work/app', 'refused']])
    expect(await trust()).toMatchObject({ ok: false, error: expect.stringContaining('/work/app') })
    expect(trusted).toEqual([])
  })

  it('saves a folder once', async () => {
    await trust()
    await trust()
    expect(trusted).toEqual(['/work/app'])
  })

  it('keeps the original casing and separators when saving a folder', async () => {
    folder = 'C:\\Users\\Steph\\Software Dev\\ollama-lab\\'
    expect(await trust('C:\\Users\\Steph\\Software Dev\\ollama-lab')).toEqual({
      ok: true,
      folder: 'C:\\Users\\Steph\\Software Dev\\ollama-lab'
    })
    expect(trusted).toEqual(['C:\\Users\\Steph\\Software Dev\\ollama-lab'])
  })

  it.each([
    [
      'the folder was refused in Muse',
      () => void (decisions = new Map([['/work/app', 'refused']]))
    ],
    ['the chat moved since the warning', () => void (folder = '/work/moved')],
    ['the chat has no folder', () => void (folder = null)],
    ['a turn is running', () => void (busy = true)]
  ])('changes nothing when %s', async (_case, arrange) => {
    arrange()
    const reply = await trust()
    expect(reply.ok).toBe(false)
    expect(trusted).toEqual([])
    expect(restartIdle).not.toHaveBeenCalled()
  })
})

describe('untrustMuseFolder', () => {
  it('removes the folder however it is written, and restarts every idle chat', () => {
    trusted = ['/work/app', '/work/other']
    expect(untrustMuseFolder('/work/app/', deps)).toEqual({ ok: true, folder: '/work/app' })
    expect(trusted).toEqual(['/work/other'])
    expect(restartIdle.mock.calls[0][0]('/anything')).toBe(true)
  })
})
