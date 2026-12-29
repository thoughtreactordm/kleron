// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  git: {
    status: vi.fn(),
    raw: vi.fn(),
    show: vi.fn(),
    reset: vi.fn(),
    checkout: vi.fn(),
    push: vi.fn(),
    diffSummary: vi.fn(),
    diff: vi.fn()
  },
  simpleGit: vi.fn(),
  env: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
// The handlers run the real git/gitService operations against this fake repo.
vi.mock('simple-git', () => ({
  simpleGit: (...args: unknown[]) => {
    h.simpleGit(...args)
    return {
      env: (env: NodeJS.ProcessEnv) => {
        h.env(env)
        return h.git
      }
    }
  }
}))
vi.mock('../../services/projectState', () => ({
  getActiveRepoPath: () => '/repo'
}))
vi.mock('../../git/repoHealth', () => ({
  noteGitFailure: vi.fn(),
  noteRepoHealth: vi.fn()
}))

import { BINARY_SNIFF_BYTES, MAX_REVIEW_FILE_BYTES } from '../../../shared/fileOps'
import { registerGitHandlers } from '../gitHandlers'
import { createGit } from '../../git/gitService'

const invoke = <T = unknown>(channel: string, payload?: unknown): Promise<T> =>
  h.handlers.get(channel)!({}, payload) as Promise<T>

describe('registerGitHandlers review fixes', () => {
  beforeEach(() => {
    h.handlers.clear()
    vi.clearAllMocks()
    registerGitHandlers()
  })

  // A terminal `git pull` must not lose the index.lock race to the panel's
  // status polling, so Kleron's git never takes the optional lock, while
  // stripping ambient guarded env vars that simple-git rejects when passed via .env().
  it('runs git with optional locks off and strips guarded ambient env vars', () => {
    vi.stubEnv('EDITOR', 'vim')
    vi.stubEnv('GIT_EDITOR', 'nano')
    try {
      createGit('/repo')
      expect(h.simpleGit).toHaveBeenCalledWith(
        '/repo',
        expect.objectContaining({
          allowEnvironment: ['GIT_OPTIONAL_LOCKS']
        })
      )
      const passedEnv = h.env.mock.calls[0][0] as NodeJS.ProcessEnv
      expect(passedEnv.GIT_OPTIONAL_LOCKS).toBe('0')
      expect(passedEnv.EDITOR).toBeUndefined()
      expect(passedEnv.GIT_EDITOR).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  describe('git:statusesForRoots', () => {
    // Paths arrive unquoted and NUL-terminated, so spaces, quotes and
    // non-ASCII names need no decoding and a CRLF console adds nothing.
    it('asks for -z output and reads paths as they are', async () => {
      h.git.raw.mockResolvedValue(
        ' M src/my file.ts\0?? caf\u00e9.txt\0 M a"b.ts\0!! node_modules/\0R  new name.ts\0old name.ts\0A  added.ts\0'
      )

      const statuses = await invoke<Record<string, unknown>>('git:statusesForRoots', ['/repo'])

      expect(h.git.raw).toHaveBeenCalledWith([
        'status',
        '--porcelain=v1',
        '-z',
        '--ignored=traditional'
      ])
      // The rename is skipped, and so is the original path that follows it.
      expect(statuses['/repo']).toEqual([
        { filepath: 'src/my file.ts', status: 'modified' },
        { filepath: 'caf\u00e9.txt', status: 'untracked' },
        { filepath: 'a"b.ts', status: 'modified' },
        { filepath: 'node_modules/', status: 'ignored' },
        { filepath: 'added.ts', status: 'new' }
      ])
    })
  })

  describe('git:branches', () => {
    it('names the worktree holding a branch, but not the active one', async () => {
      h.git.raw.mockResolvedValue(
        [
          '*\0refs/heads/main\0/repo',
          ' \0refs/heads/feature/in-worktree\0C:/Temp/scratch-wt',
          ' \0refs/heads/idle\0',
          ' \0refs/remotes/origin/HEAD\0',
          ' \0refs/remotes/origin/main\0',
          ''
        ].join('\n')
      )

      expect(await invoke('git:branches')).toEqual({
        local: ['main', 'feature/in-worktree', 'idle'],
        remote: ['main'],
        heldByWorktree: { 'feature/in-worktree': 'C:/Temp/scratch-wt' }
      })
    })
  })

  describe('git:discardFile', () => {
    it('restores a newly staged file that was edited again from the index, never deleting it', async () => {
      h.git.status.mockResolvedValue({
        files: [{ path: 'src/new.ts', index: 'A', working_dir: 'M' }]
      })

      await invoke('git:discardFile', { filepath: 'src/new.ts' })

      expect(h.git.checkout).toHaveBeenCalledWith(['--', 'src/new.ts'])
      expect(h.git.raw).not.toHaveBeenCalled()
      expect(h.git.reset).not.toHaveBeenCalled()
    })

    it('unstages a newly added file (index === A) without checking out HEAD', async () => {
      h.git.status.mockResolvedValue({
        files: [{ path: 'src/new.ts', index: 'A', working_dir: ' ' }]
      })

      await invoke('git:discardFile', { filepath: 'src/new.ts' })

      expect(h.git.reset).toHaveBeenCalledWith(['HEAD', '--', 'src/new.ts'])
      expect(h.git.checkout).not.toHaveBeenCalled()
    })

    it('restores a tracked modified file from HEAD', async () => {
      h.git.status.mockResolvedValue({
        files: [{ path: 'src/existing.ts', index: ' ', working_dir: 'M' }]
      })

      await invoke('git:discardFile', { filepath: 'src/existing.ts' })

      expect(h.git.checkout).toHaveBeenCalledWith(['HEAD', '--', 'src/existing.ts'])
      expect(h.git.reset).not.toHaveBeenCalled()
    })
  })

  describe('git:panelStatus unpushed count', () => {
    it('uses status.ahead when the branch has an upstream', async () => {
      h.git.status.mockResolvedValue({
        files: [],
        tracking: 'origin/feat',
        current: 'feat',
        detached: false,
        ahead: 3,
        behind: 1
      })

      const res = await invoke<{ unpushed: number; hasUpstream: boolean }>('git:panelStatus')

      expect(res.unpushed).toBe(3)
      expect(res.hasUpstream).toBe(true)
      expect(h.git.raw).not.toHaveBeenCalled()
    })

    it('counts commits ahead of origin/<branch> when no upstream is configured', async () => {
      h.git.status.mockResolvedValue({
        files: [],
        tracking: null,
        current: 'feat',
        detached: false,
        ahead: 0,
        behind: 0
      })
      h.git.raw.mockResolvedValue('2\n')

      const res = await invoke<{ unpushed: number; hasUpstream: boolean }>('git:panelStatus')

      expect(h.git.raw).toHaveBeenCalledWith(['rev-list', '--count', 'origin/feat..feat'])
      expect(res.unpushed).toBe(2)
      expect(res.hasUpstream).toBe(false)
    })

    it('reports 0 unpushed when origin/<branch> does not exist or HEAD is detached', async () => {
      h.git.status.mockResolvedValueOnce({
        files: [],
        tracking: null,
        current: 'local-only',
        detached: false,
        ahead: 0,
        behind: 0
      })
      h.git.raw.mockRejectedValueOnce(new Error('unknown revision'))

      const noOrigin = await invoke<{ unpushed: number }>('git:panelStatus')
      expect(noOrigin.unpushed).toBe(0)

      h.git.raw.mockClear()
      h.git.status.mockResolvedValueOnce({
        files: [],
        tracking: null,
        current: 'HEAD',
        detached: true,
        ahead: 0,
        behind: 0
      })

      const detached = await invoke<{ unpushed: number }>('git:panelStatus')
      expect(detached.unpushed).toBe(0)
      expect(h.git.raw).not.toHaveBeenCalled()
    })
  })

  describe('git:push', () => {
    it('throws when HEAD is detached instead of pushing HEAD as a branch name', async () => {
      h.git.status.mockResolvedValue({
        current: 'HEAD',
        detached: true,
        tracking: null
      })

      await expect(invoke('git:push')).rejects.toThrow(/HEAD is detached/i)
      expect(h.git.push).not.toHaveBeenCalled()
    })

    it('sets upstream on origin when pushing an untracked branch', async () => {
      h.git.status.mockResolvedValue({
        current: 'feat/new',
        detached: false,
        tracking: null
      })

      await invoke('git:push')

      expect(h.git.push).toHaveBeenCalledWith(['--set-upstream', 'origin', 'feat/new'])
    })
  })

  describe('git:diffPatch', () => {
    it('leaves out pre-dirty and binary files before capping, and skips artifacts', async () => {
      h.git.diffSummary.mockResolvedValue({
        files: [
          { file: 'src/a.ts', insertions: 2, deletions: 1, binary: false },
          { file: 'dirty.ts', insertions: 5, deletions: 0, binary: false },
          { file: 'logo.png', before: 0, after: 10, binary: true },
          { file: '.kleron/artifacts/m/v2.html', insertions: 900, deletions: 0, binary: false }
        ]
      })
      h.git.diff.mockResolvedValue('+a')

      const res = await invoke('git:diffPatch', {
        ref: 'abc1234',
        cwd: '/repo',
        exclude: ['dirty.ts']
      })

      expect(h.git.diff).toHaveBeenCalledTimes(1)
      expect(h.git.diff).toHaveBeenCalledWith(['abc1234', '--', 'src/a.ts'])
      expect(res).toEqual({
        files: [
          { filePath: 'src/a.ts', additions: 2, deletions: 1, patch: '+a' },
          {
            filePath: '.kleron/artifacts/m/v2.html',
            additions: 900,
            deletions: 0,
            patch: '',
            truncated: 'generated'
          }
        ]
      })
    })
  })

  describe('git:getFileAtRef', () => {
    const read = (): Promise<unknown> =>
      invoke('git:getFileAtRef', { ref: 'HEAD', filepath: 'src/a.ts' })

    it('reads a file the ref does not have as empty', async () => {
      h.git.show.mockRejectedValue(new Error("fatal: path 'src/a.ts' does not exist in 'HEAD'"))
      h.git.raw.mockResolvedValue('')
      expect(await read()).toBe('')
    })

    it('fails when git cannot read a file the ref does have', async () => {
      h.git.show.mockRejectedValue(new Error('fatal: unable to read object'))
      h.git.raw.mockResolvedValue('src/a.ts\n')
      await expect(read()).rejects.toThrow('unable to read object')
    })
  })

  describe('git:getFileAtRefCapped', () => {
    const read = (ref = 'HEAD'): Promise<unknown> =>
      invoke('git:getFileAtRefCapped', { ref, filepath: 'src/a.ts' })

    it('loads a blob under the limit, and one exactly at it', async () => {
      h.git.show.mockResolvedValue('text')
      h.git.raw.mockResolvedValue(`${MAX_REVIEW_FILE_BYTES}
`)
      expect(await read()).toEqual({ status: 'ok', content: 'text' })
      expect(h.git.raw).toHaveBeenCalledWith(['cat-file', '-s', 'HEAD:src/a.ts'])
    })

    it('reports a blob over the limit as too large without loading it', async () => {
      h.git.raw.mockResolvedValue(`${MAX_REVIEW_FILE_BYTES + 1}
`)
      expect(await read()).toEqual({ status: 'too-large' })
      expect(h.git.show).not.toHaveBeenCalled()
    })

    it('reports a blob with a NUL in its first characters as binary', async () => {
      h.git.raw.mockResolvedValue('3')
      h.git.show.mockResolvedValue('MZ' + String.fromCharCode(0) + 'binary')
      expect(await read()).toEqual({ status: 'binary' })
    })

    it('loads a blob whose only NUL is past the first characters', async () => {
      const late = 'a'.repeat(BINARY_SNIFF_BYTES) + String.fromCharCode(0)
      h.git.raw.mockResolvedValue('8001')
      h.git.show.mockResolvedValue(late)
      expect(await read()).toEqual({ status: 'ok', content: late })
    })

    it('reads no version at the ref, or an unsafe ref, as an empty base', async () => {
      h.git.raw.mockRejectedValue(new Error('fatal: path does not exist'))
      expect(await read()).toEqual({ status: 'ok', content: '' })
      expect(await read('--upload-pack=x')).toEqual({ status: 'ok', content: '' })
      expect(h.git.show).not.toHaveBeenCalled()
    })
  })
})
