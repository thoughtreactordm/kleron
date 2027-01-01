import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFileSync } from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { showOnlyFolder } from '../../services/__tests__/spaceFixtures'
import { stageOwnedFile } from '../gitService'
import {
  applyWorktreeToIndex,
  createWorktree,
  discardWorktreeChanges,
  getWorktreeChanges,
  getWorktreeChurn,
  getWorktreeDiff,
  initProjectRepo,
  isGitWorkTree,
  listWorktrees,
  mergeWorktree,
  removeLandedWorktree,
  removeWorktree,
  type WorktreeInfo
} from '../WorktreeService'

// Real git against a temp repo: the point is what lands in the checkout's index, so mocking git
// would test nothing.

let repo: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

function write(dir: string, file: string, content: string): void {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.writeFileSync(path.join(dir, file), content)
}

const head = (): string => git(repo, 'rev-parse', 'HEAD').trim()
const status = (): string => git(repo, 'status', '--porcelain')

async function newWorktree(): Promise<WorktreeInfo> {
  return createWorktree({ projectPath: repo, agentLabel: 'claude', terminalId: 't1' })
}

async function worktreeExists(id: string): Promise<boolean> {
  return (await listWorktrees(repo)).some((w) => w.id === id)
}

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wt-')))
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'config', 'user.name', 'Test')
  write(repo, 'a.txt', 'one\ntwo\nthree\n')
  write(repo, 'b.txt', 'bee\n')
  write(repo, '.gitignore', '.claude/worktrees/\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'init')
  showOnlyFolder(repo)
})

afterEach(() => {
  showOnlyFolder(null)
  fs.rmSync(repo, { recursive: true, force: true })
})

describe('applyWorktreeToIndex', { timeout: 20_000 }, () => {
  it('stages uncommitted worktree changes without committing, then removes the worktree', async () => {
    const wt = await newWorktree()
    const before = head()
    write(wt.path, 'a.txt', 'one\nTWO\nthree\n')
    write(wt.path, 'src/new.ts', 'export {}\n')

    const result = await applyWorktreeToIndex(wt.id, { folderPath: repo })

    expect(result).toEqual({
      ok: true,
      files: [
        { path: 'a.txt', status: 'M', additions: 1, deletions: 1 },
        { path: 'src/new.ts', status: 'A', additions: 1, deletions: 0 }
      ]
    })
    expect(head()).toBe(before)
    expect(status()).toBe('M  a.txt\nA  src/new.ts\n')
    expect(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD'))).toBe(false)
    expect(await worktreeExists(wt.id)).toBe(false)
    expect(git(repo, 'branch', '--list', wt.branch).trim()).toBe('')
  })

  it('merges over a diverged HEAD while unrelated changes are staged', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'one\ntwo\nthree\nfour\n')
    git(wt.path, 'commit', '-qam', 'agent commit')

    write(repo, 'z.txt', 'zed\n')
    git(repo, 'add', 'z.txt')
    git(repo, 'commit', '-qm', 'diverge')
    write(repo, 'b.txt', 'user staged\n')
    git(repo, 'add', 'b.txt')
    const before = head()

    const result = await applyWorktreeToIndex(wt.id, { folderPath: repo })

    expect(result.ok).toBe(true)
    expect(head()).toBe(before)
    expect(status()).toBe('M  a.txt\nM  b.txt\n')
    expect(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8')).toBe('user staged\n')
  })

  it('returns the conflicting files and leaves the checkout and worktree untouched', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'one\nagent\nthree\n')
    write(repo, 'a.txt', 'one\nuser\nthree\n')
    git(repo, 'commit', '-qam', 'user edit')
    const before = head()

    const result = await applyWorktreeToIndex(wt.id, { folderPath: repo })

    expect(result).toMatchObject({ ok: false, reason: 'conflict', files: ['a.txt'] })
    expect(head()).toBe(before)
    expect(status()).toBe('')
    expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\nuser\nthree\n')
    expect(await worktreeExists(wt.id)).toBe(true)
  })

  it('refuses when the checkout has uncommitted changes to an overlapping path', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'one\nagent\nthree\n')
    write(wt.path, 'b.txt', 'agent bee\n')
    write(repo, 'b.txt', 'user dirty\n')

    const result = await applyWorktreeToIndex(wt.id, { folderPath: repo })

    expect(result).toMatchObject({ ok: false, reason: 'dirty-overlap', files: ['b.txt'] })
    expect(status()).toBe(' M b.txt\n')
    expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
    expect(await worktreeExists(wt.id)).toBe(true)
  })

  it('treats an untracked checkout file at a path the worktree adds as an overlap', async () => {
    const wt = await newWorktree()
    write(wt.path, 'c.txt', 'agent\n')
    write(repo, 'c.txt', 'user\n')

    const result = await applyWorktreeToIndex(wt.id, { folderPath: repo })

    expect(result).toMatchObject({ ok: false, reason: 'dirty-overlap', files: ['c.txt'] })
    expect(await worktreeExists(wt.id)).toBe(true)
  })

  it('removes a worktree with no changes and reports nothing applied', async () => {
    const wt = await newWorktree()

    expect(await applyWorktreeToIndex(wt.id, { folderPath: repo })).toEqual({
      ok: true,
      files: []
    })
    expect(await worktreeExists(wt.id)).toBe(false)
  })

  it('runs beforeRemove only on success', async () => {
    const wt = await newWorktree()
    write(wt.path, 'b.txt', 'agent\n')
    write(repo, 'b.txt', 'dirty\n')
    const removed: string[] = []
    const beforeRemove = async (w: WorktreeInfo): Promise<void> => {
      removed.push(w.id)
    }

    await applyWorktreeToIndex(wt.id, { folderPath: repo, beforeRemove })
    expect(removed).toEqual([])

    git(repo, 'checkout', '--', 'b.txt')
    await applyWorktreeToIndex(wt.id, { folderPath: repo, beforeRemove })
    expect(removed).toEqual([wt.id])
  })

  it.each([
    ['a new file', (dir: string) => write(dir, 'late.txt', 'late\n')],
    [
      'a new commit',
      (dir: string) => {
        write(dir, 'late.txt', 'late\n')
        git(dir, 'add', '-A')
        git(dir, 'commit', '-qm', 'late commit')
      }
    ]
  ])('keeps the worktree when %s arrives while it applies', async (_name, change) => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')

    const result = await applyWorktreeToIndex(wt.id, {
      folderPath: repo,
      beforeRemove: async (w) => change(w.path)
    })

    expect(result).toMatchObject({ ok: true, kept: { reason: 'new-changes' } })
    expect(status()).toBe('M  a.txt\n')
    expect(fs.readFileSync(path.join(wt.path, 'late.txt'), 'utf8')).toBe('late\n')
    expect(git(repo, 'branch', '--list', wt.branch).trim()).not.toBe('')

    // Once the staged changes are committed, applying again brings over the rest.
    git(repo, 'commit', '-qm', 'applied')
    expect(await applyWorktreeToIndex(wt.id, { folderPath: repo })).toEqual({
      ok: true,
      files: [{ path: 'late.txt', status: 'A', additions: 1, deletions: 0 }]
    })
    expect(await worktreeExists(wt.id)).toBe(false)
  })

  it('applies new files that the git config hides from status', async () => {
    const wt = await newWorktree()
    git(repo, 'config', 'status.showUntrackedFiles', 'no')
    write(wt.path, 'new.txt', 'new\n')
    expect(await applyWorktreeToIndex(wt.id, { folderPath: repo })).toMatchObject({
      ok: true,
      files: [{ path: 'new.txt', status: 'A' }]
    })
    expect(git(repo, 'show', ':new.txt')).toBe('new\n')
  })

  it('rejects an unknown worktree id', async () => {
    await expect(applyWorktreeToIndex('wt-nope', { folderPath: repo })).rejects.toThrow(
      /no longer exists/
    )
  })
})

describe('mergeWorktree', { timeout: 20_000 }, () => {
  it('brings commits, edits, staged changes and new files into the checkout', async () => {
    const wt = await newWorktree()
    write(wt.path, 'committed.txt', 'committed\n')
    git(wt.path, 'add', '-A')
    git(wt.path, 'commit', '-qm', 'agent commit')
    write(wt.path, 'a.txt', 'one\nEDITED\nthree\n')
    write(wt.path, 'b.txt', 'staged bee\n')
    git(wt.path, 'add', 'b.txt')
    write(wt.path, 'src/new.ts', 'export {}\n')

    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: true })

    // The commit, because files on disk get CRLF with `core.autocrlf=true`.
    const landed = ['committed.txt', 'a.txt', 'b.txt', 'src/new.ts'].map((file) =>
      git(repo, 'show', `HEAD:${file}`)
    )
    expect(landed).toEqual(['committed\n', 'one\nEDITED\nthree\n', 'staged bee\n', 'export {}\n'])
    expect(status()).toBe('')
  })

  it('merges only uncommitted changes, under the given commit message', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    write(wt.path, 'new.txt', 'new\n')
    expect(await mergeWorktree(wt.branch, wt.path, 'chore: card title')).toMatchObject({
      success: true,
      merged: true
    })
    expect(git(repo, 'show', 'HEAD:new.txt')).toBe('new\n')
    expect(git(repo, 'log', '--format=%s')).toBe('chore: card title\ninit\n')
  })

  it('adds no commit of its own when everything is committed', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: true })
    expect(git(repo, 'log', '--format=%s')).toBe('agent commit\ninit\n')
  })

  it('says there was nothing to merge for an untouched worktree', async () => {
    const wt = await newWorktree()
    const before = head()
    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: false })
    expect(head()).toBe(before)
  })

  it('brings over new files that the git config hides from status', async () => {
    const wt = await newWorktree()
    git(repo, 'config', 'status.showUntrackedFiles', 'no')
    write(wt.path, 'new.txt', 'new\n')
    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: true })
    expect(git(repo, 'show', 'HEAD:new.txt')).toBe('new\n')
  })

  it('undoes a conflicting merge and keeps all the work in the worktree', async () => {
    const wt = await newWorktree()
    write(wt.path, 'b.txt', 'agent bee\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    write(wt.path, 'a.txt', 'one\nagent\nthree\n')
    write(repo, 'a.txt', 'one\nuser\nthree\n')
    git(repo, 'commit', '-qam', 'user edit')
    const before = head()

    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({
      success: false,
      merged: false,
      conflict: true
    })
    expect(head()).toBe(before)
    expect(status()).toBe('')
    expect(fs.readFileSync(path.join(wt.path, 'a.txt'), 'utf8')).toBe('one\nagent\nthree\n')
    expect(fs.readFileSync(path.join(wt.path, 'b.txt'), 'utf8')).toBe('agent bee\n')
    expect(await worktreeExists(wt.id)).toBe(true)
  })

  it.each([
    ['with a reason', 'echo "lint failed: a.txt" >&2\nexit 1\n', /lint failed: a\.txt/],
    ['silently', 'exit 1\n', /commit hook may have rejected it/]
  ])('changes nothing when a hook rejects the commit %s', async (_name, script, reason) => {
    const wt = await newWorktree()
    write(wt.path, 'c.txt', 'committed\n')
    git(wt.path, 'add', '-A')
    git(wt.path, 'commit', '-qm', 'agent commit')
    write(wt.path, 'b.txt', 'staged\n')
    git(wt.path, 'add', 'b.txt')
    write(wt.path, 'a.txt', 'unstaged\n')
    write(wt.path, 'new.txt', 'new\n')
    const [before, wtHead] = [head(), git(wt.path, 'rev-parse', 'HEAD')]
    const wtStatus = git(wt.path, 'status', '--porcelain')
    const hook = path.join(repo, '.git', 'hooks', 'pre-commit')
    write(path.dirname(hook), 'pre-commit', `#!/bin/sh\n${script}`)
    fs.chmodSync(hook, 0o755)

    const result = await mergeWorktree(wt.branch, wt.path)

    expect(result).toMatchObject({ success: false, merged: false })
    expect(result.conflict).toBeUndefined()
    expect(result.error).toMatch(reason)
    expect(head()).toBe(before)
    expect(status()).toBe('')
    expect(git(wt.path, 'rev-parse', 'HEAD')).toBe(wtHead)
    expect(git(wt.path, 'status', '--porcelain')).toBe(wtStatus)
  })

  it('undoes and reports a merge that git leaves uncommitted', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    write(repo, 'b.txt', 'user\n')
    git(repo, 'commit', '-qam', 'user edit')
    git(repo, 'config', 'branch.main.mergeoptions', '--no-commit')
    const before = head()

    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: false, merged: false })
    expect(head()).toBe(before)
    expect(status()).toBe('')
  })

  it('undoes a merge that a hook refuses, and gives its reason', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    write(repo, 'b.txt', 'user\n')
    git(repo, 'commit', '-qam', 'user edit')
    const hook = path.join(repo, '.git', 'hooks', 'pre-merge-commit')
    write(path.dirname(hook), 'pre-merge-commit', '#!/bin/sh\necho "not today" >&2\nexit 1\n')
    fs.chmodSync(hook, 0o755)
    const before = head()

    const result = await mergeWorktree(wt.branch, wt.path)

    expect(result).toMatchObject({ success: false, merged: false })
    expect(result.conflict).toBeUndefined()
    expect(result.error).toMatch(/so it was undone.*not today/)
    expect(head()).toBe(before)
    expect(status()).toBe('')
  })

  it('leaves a merge the user has in progress alone', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    git(repo, 'checkout', '-q', '-b', 'side')
    write(repo, 'b.txt', 'side\n')
    git(repo, 'commit', '-qam', 'side edit')
    git(repo, 'checkout', '-q', 'main')
    write(repo, 'b.txt', 'user\n')
    git(repo, 'commit', '-qam', 'user edit')
    expect(() => execFileSync('git', ['merge', 'side'], { cwd: repo, stdio: 'pipe' })).toThrow()

    const result = await mergeWorktree(wt.branch, wt.path)

    expect(result).toMatchObject({ success: false, merged: false })
    expect(result.conflict).toBeUndefined()
    expect(status()).toBe('UU b.txt\n')
    expect(fs.existsSync(path.join(repo, '.git', 'MERGE_HEAD'))).toBe(true)
  })

  describe('over CRLF files that git has to read again', () => {
    beforeEach(() => {
      git(repo, 'config', 'core.autocrlf', 'true')
    })

    /** Checks a.txt and b.txt out with CRLF, then makes git's cached stat for them stale. */
    function staleCheckout(): void {
      for (const file of ['a.txt', 'b.txt']) {
        fs.rmSync(path.join(repo, file))
        git(repo, 'checkout', '--', file)
        expect(fs.readFileSync(path.join(repo, file), 'utf8')).toContain('\r\n')
        const later = new Date(Date.now() + 60_000)
        fs.utimesSync(path.join(repo, file), later, later)
      }
    }

    it.each(['fast-forward', 'merge commit'])('merges with a %s', async (kind) => {
      const wt = await newWorktree()
      write(wt.path, 'a.txt', 'agent\r\n')
      if (kind === 'merge commit') {
        write(repo, 'c.txt', 'user\r\n')
        git(repo, 'add', 'c.txt')
        git(repo, 'commit', '-qm', 'user file')
      }
      staleCheckout()

      expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: true })
      expect(git(repo, 'show', 'HEAD:a.txt')).toBe('agent\n')
      expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('agent\r\n')
    })

    it('undoes a conflicting merge', async () => {
      const wt = await newWorktree()
      write(wt.path, 'a.txt', 'agent\r\n')
      write(wt.path, 'b.txt', 'agent bee\r\n')
      write(repo, 'a.txt', 'user\r\n')
      git(repo, 'commit', '-qam', 'user edit')
      staleCheckout()

      expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ conflict: true })
      expect(status()).toBe('')
      expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('user\r\n')
      expect(fs.readFileSync(path.join(repo, 'b.txt'), 'utf8')).toBe('bee\r\n')
    })
  })

  it.each(['renamed', 'detached'])('brings over uncommitted work when %s', async (state) => {
    const wt = await newWorktree()
    if (state === 'renamed') git(wt.path, 'branch', '-m', 'feat/renamed')
    else git(wt.path, 'checkout', '-q', '--detach')
    write(wt.path, 'c.txt', 'committed\n')
    git(wt.path, 'add', '-A')
    git(wt.path, 'commit', '-qm', 'agent commit')
    write(wt.path, 'new.txt', 'new\n')
    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: true })
    expect(git(repo, 'show', 'HEAD:c.txt')).toBe('committed\n')
    expect(git(repo, 'show', 'HEAD:new.txt')).toBe('new\n')
  })
})

describe('a worktree git is stopped partway through', { timeout: 30_000 }, () => {
  const editor = ['-c', 'core.editor=true']
  const stops = (cwd: string, ...args: string[]): void =>
    expect(() => execFileSync('git', args, { cwd, stdio: 'pipe' })).toThrow()
  const commit = (cwd: string, file: string, content: string, message: string): string => {
    write(cwd, file, content)
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-qm', message)
    return git(cwd, 'rev-parse', 'HEAD').trim()
  }
  const resolve = (cwd: string): void => {
    write(cwd, 'a.txt', 'both\n')
    git(cwd, 'add', 'a.txt')
  }
  /** Leaves git's conflict in `a.txt`, with the commit for `c.txt` still to be replayed. */
  const rebaseConflict = (dir: string, ...args: string[]): void =>
    stops(dir, 'rebase', '-q', ...args, 'main')
  const pickConflict = (dir: string): void => stops(dir, 'cherry-pick', 'other~1', 'other')

  // Each starts with the worktree on its own branch, which has commits for a.txt and then c.txt.
  // `main` changed a.txt too, and so did `other`, which has a second commit for d.txt.
  const states: Record<string, [command: string, setUp: (dir: string) => void]> = {
    'rebase conflict': ['rebase', (dir) => rebaseConflict(dir)],
    'rebase conflict, staged': [
      'rebase',
      (dir) => {
        rebaseConflict(dir)
        resolve(dir)
      }
    ],
    'rebase conflict, apply backend': ['rebase', (dir) => rebaseConflict(dir, '--apply')],
    'rebase stopped at edit': [
      'rebase',
      (dir) => {
        const todo = 'sequence.editor=sed -i.bak -e "1s/^pick/edit/"'
        execFileSync('git', ['-c', todo, 'rebase', '-i', 'HEAD~2'], { cwd: dir, stdio: 'pipe' })
        expect(git(dir, 'status', '--porcelain')).toBe('')
      }
    ],
    'merge conflict': ['merge', (dir) => stops(dir, 'merge', 'main')],
    'merge conflict, staged': [
      'merge',
      (dir) => {
        stops(dir, 'merge', 'main')
        resolve(dir)
      }
    ],
    'cherry-pick conflict': ['cherry-pick', pickConflict],
    'cherry-pick conflict, staged': [
      'cherry-pick',
      (dir) => {
        pickConflict(dir)
        resolve(dir)
      }
    ],
    'cherry-pick conflict, committed by hand': [
      'cherry-pick',
      (dir) => {
        pickConflict(dir)
        resolve(dir)
        git(dir, 'commit', '-qm', 'picked by hand')
        expect(git(dir, 'status', '--porcelain')).toBe('')
      }
    ],
    'revert conflict': [
      'revert',
      (dir) => {
        commit(dir, 'a.txt', 'newer\n', 'change it again')
        stops(dir, 'revert', '--no-edit', 'HEAD~2')
      }
    ],
    'revert conflict, committed by hand': [
      'revert',
      (dir) => {
        commit(dir, 'a.txt', 'newer\n', 'change it again')
        stops(dir, 'revert', '--no-edit', 'HEAD~2', 'HEAD~1')
        resolve(dir)
        git(dir, 'commit', '-qm', 'reverted by hand')
      }
    ],
    'git am conflict': [
      'am',
      (dir) => {
        const patches = path.join(repo, '.git', 'patches')
        git(dir, 'format-patch', '-q', '-o', patches, 'main..other')
        stops(dir, 'am', ...fs.readdirSync(patches).map((name) => path.join(patches, name)))
        expect(git(dir, 'status', '--porcelain')).toBe('')
      }
    ]
  }

  const readTree = (dir: string): Record<string, string> =>
    Object.fromEntries(
      fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        // Background git maintenance can unlink maintenance.lock between readdir and readFile.
        .filter((entry) => entry.isFile() && entry.name !== 'maintenance.lock')
        .map((entry) => path.join(entry.parentPath, entry.name))
        .sort()
        .map((file) => [path.relative(dir, file), fs.readFileSync(file, 'base64')])
    )
  /** Every byte in the checkout, the worktree and git's own folder: index, refs, rebase state. */
  const everything = (): Record<string, string> => readTree(repo)

  const act = {
    merge: async (wt: WorktreeInfo): Promise<{ ok: boolean; error?: string }> => {
      const { success, error } = await mergeWorktree(wt.branch, wt.path)
      return { ok: success, error }
    },
    apply: async (
      wt: WorktreeInfo,
      beforeRemove?: () => Promise<void>
    ): Promise<{ ok: boolean; error?: string }> =>
      applyWorktreeToIndex(wt.id, { folderPath: repo, beforeRemove })
  }
  const actions = Object.keys(act) as Array<keyof typeof act>
  const cases = Object.keys(states).flatMap((name) => actions.map((a) => [a, name] as const))

  let wt: WorktreeInfo

  beforeEach(async () => {
    git(repo, 'branch', 'other')
    wt = await newWorktree()
    commit(wt.path, 'a.txt', 'agent\n', 'agent edit')
    commit(wt.path, 'c.txt', 'later\n', 'agent file')
    git(repo, 'checkout', '-q', 'other')
    commit(repo, 'a.txt', 'other\n', 'other edit')
    commit(repo, 'd.txt', 'other\n', 'other file')
    git(repo, 'checkout', '-q', 'main')
    commit(repo, 'a.txt', 'user\n', 'user edit')
    // A diverged checkout would refuse for its own reason: the conflict in a.txt.
    git(repo, 'checkout', '-q', '--detach', 'main~1')
  })

  it.each(cases)('%s refuses at a %s, changing nothing', async (action, name) => {
    const [command, setUp] = states[name]
    setUp(wt.path)
    const before = everything()
    const beforeRemove = vi.fn(async () => {})

    const result = await act[action](wt, beforeRemove)

    expect(everything()).toEqual(before)
    expect(beforeRemove).not.toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false })
    expect(result.error).toContain(`${command} in progress`)
    expect(result.error).toContain(`git ${command} --continue`)
    expect(result.error).toContain(`git ${command} --abort`)
  })

  it.each(actions)('%s refuses during a bisect, then works once it is reset', async (action) => {
    git(wt.path, 'bisect', 'start', 'HEAD', 'HEAD~2')
    expect(fs.existsSync(path.join(wt.path, 'c.txt'))).toBe(false)
    const before = everything()

    const result = await act[action](wt)

    expect(everything()).toEqual(before)
    expect(result).toMatchObject({ ok: false })
    expect(result.error).toContain('bisect in progress')
    expect(result.error).toContain('git bisect reset')
    expect(result.error).not.toMatch(/--continue|--abort/)

    execFileSync('git', ['bisect', 'reset'], { cwd: wt.path, stdio: 'pipe' })
    expect(await act[action](wt)).toMatchObject({ ok: true })
    expect(git(repo, 'show', ':c.txt')).toBe('later\n')
  })

  it.each(actions)('%s refuses unmerged paths with nothing in progress', async (action) => {
    write(wt.path, 'a.txt', 'stashed\n')
    git(wt.path, 'stash')
    commit(wt.path, 'a.txt', 'newer\n', 'change it again')
    stops(wt.path, 'stash', 'pop')
    const before = everything()

    const result = await act[action](wt)

    expect(everything()).toEqual(before)
    expect(result).toMatchObject({ ok: false })
    expect(result.error).toContain('unresolved merge conflicts in a.txt')
  })

  it.each(actions)('%s brings over every commit once the rebase is finished', async (action) => {
    rebaseConflict(wt.path)
    resolve(wt.path)
    git(repo, 'checkout', '-q', 'main')
    expect(await act[action](wt)).toMatchObject({ ok: false })
    execFileSync('git', [...editor, 'rebase', '--continue'], { cwd: wt.path, stdio: 'pipe' })

    expect(await act[action](wt)).toMatchObject({ ok: true })
    expect(git(repo, 'show', ':a.txt')).toBe('both\n')
    expect(git(repo, 'show', ':c.txt')).toBe('later\n')
  })

  it.each(actions)('%s works again once the rebase is aborted', async (action) => {
    rebaseConflict(wt.path)
    git(wt.path, 'rebase', '--abort')

    expect(await act[action](wt)).toMatchObject({ ok: true })
    expect(git(repo, 'show', ':a.txt')).toBe('agent\n')
    expect(git(repo, 'show', ':c.txt')).toBe('later\n')
  })

  it.each(actions)('%s still works on a detached HEAD', async (action) => {
    git(wt.path, 'checkout', '-q', '--detach')
    commit(wt.path, 'e.txt', 'detached\n', 'detached commit')
    write(wt.path, 'new.txt', 'new\n')

    expect(await act[action](wt)).toMatchObject({ ok: true })
    expect(git(repo, 'show', ':c.txt')).toBe('later\n')
    expect(git(repo, 'show', ':e.txt')).toBe('detached\n')
    expect(git(repo, 'show', ':new.txt')).toBe('new\n')
  })
})

describe('removeLandedWorktree', { timeout: 20_000 }, () => {
  const branchKept = (branch: string): boolean =>
    git(repo, 'branch', '--list', branch).trim() !== ''

  async function mergedWorktree(): Promise<{ wt: WorktreeInfo; tip: string }> {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    const { tip } = await mergeWorktree(wt.branch, wt.path)
    return { wt, tip: tip! }
  }

  it('removes the folder and branch once everything landed', async () => {
    const { wt, tip } = await mergedWorktree()
    expect(await removeLandedWorktree(wt.path, wt.branch, tip)).toBeUndefined()
    expect(fs.existsSync(wt.path)).toBe(false)
    expect(branchKept(wt.branch)).toBe(false)
  })

  it.each([
    ['a new file', (dir: string) => write(dir, 'late.txt', 'late\n')],
    [
      'a new file the git config hides',
      (dir: string) => {
        git(repo, 'config', 'status.showUntrackedFiles', 'no')
        write(dir, 'late.txt', 'late\n')
      }
    ],
    [
      'a new commit',
      (dir: string) => {
        write(dir, 'late.txt', 'late\n')
        git(dir, 'add', '-A')
        git(dir, 'commit', '-qm', 'late commit')
      }
    ]
  ])('keeps the folder and branch when %s came in later', async (_name, change) => {
    const { wt, tip } = await mergedWorktree()
    change(wt.path)

    expect(await removeLandedWorktree(wt.path, wt.branch, tip)).toEqual({ reason: 'new-changes' })
    expect(fs.readFileSync(path.join(wt.path, 'late.txt'), 'utf8')).toBe('late\n')
    expect(branchKept(wt.branch)).toBe(true)

    // Merging again brings the rest over and cleans up.
    const again = await mergeWorktree(wt.branch, wt.path)
    expect(again).toMatchObject({ success: true, merged: true })
    expect(await removeLandedWorktree(wt.path, wt.branch, again.tip!)).toBeUndefined()
    expect(git(repo, 'show', 'HEAD:late.txt')).toBe('late\n')
  })

  it("gives git's reason when it refuses a clean worktree", async () => {
    const { wt, tip } = await mergedWorktree()
    git(repo, 'worktree', 'lock', wt.path)
    expect(await removeLandedWorktree(wt.path, wt.branch, tip)).toMatchObject({
      reason: 'refused',
      detail: expect.stringContaining('locked')
    })
    expect(fs.existsSync(wt.path)).toBe(true)
    expect(branchKept(wt.branch)).toBe(true)
  })

  it('removes a worktree whose files differ only by CRLF line endings', async () => {
    const wt = await newWorktree()
    git(repo, 'config', 'core.autocrlf', 'true')
    write(wt.path, 'b.txt', 'agent\n')
    write(wt.path, 'a.txt', 'one\r\ntwo\r\nthree\r\n')
    // Newer than the index, so git compares the content instead of trusting its cached stat.
    const later = new Date(Date.now() + 3_600_000)
    fs.utimesSync(path.join(wt.path, 'a.txt'), later, later)
    const { tip } = await mergeWorktree(wt.branch, wt.path)

    expect(await removeLandedWorktree(wt.path, wt.branch, tip!)).toBeUndefined()
    expect(fs.existsSync(wt.path)).toBe(false)
    expect(git(repo, 'show', 'HEAD:a.txt')).toBe('one\ntwo\nthree\n')
  })

  it('keeps a branch with commits the detached worktree did not bring over', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'on the branch\n')
    git(wt.path, 'commit', '-qam', 'left behind')
    git(wt.path, 'checkout', '-q', '--detach', 'main')
    write(wt.path, 'b.txt', 'detached\n')
    const { tip } = await mergeWorktree(wt.branch, wt.path)

    expect(await removeLandedWorktree(wt.path, wt.branch, tip!)).toBeUndefined()
    expect(git(repo, 'show', 'HEAD:b.txt')).toBe('detached\n')
    expect(git(repo, 'show', `${wt.branch}:a.txt`)).toBe('on the branch\n')
  })
})

describe('getWorktreeChanges', () => {
  it('reports committed, uncommitted and untracked changes without touching the worktree index', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'one\ntwo\nthree\nfour\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    write(wt.path, 'b.txt', 'changed\n')
    write(wt.path, 'new.txt', 'brand new\n')

    const { files } = await getWorktreeChanges(wt.id, repo)

    expect(
      files.map(({ path: p, status: st, additions, deletions }) => [p, st, additions, deletions])
    ).toEqual([
      ['a.txt', 'M', 1, 0],
      ['b.txt', 'M', 1, 1],
      ['new.txt', 'A', 1, 0]
    ])
    expect(files[0].patch).toContain('+four')
    expect(files[2].patch).toContain('+brand new')
    // The real index is untouched: b.txt stays unstaged, new.txt untracked.
    expect(git(wt.path, 'status', '--porcelain')).toBe(' M b.txt\n?? new.txt\n')
  })

  it('is empty for an untouched worktree', async () => {
    const wt = await newWorktree()
    expect(await getWorktreeChanges(wt.id, repo)).toEqual({ files: [], branch: wt.branch })
  })

  it('reports missing instead of throwing when the worktree no longer exists', async () => {
    expect(await getWorktreeChanges('wt-gone', repo)).toEqual({ files: [], missing: true })
  })
})

describe('getWorktreeDiff', () => {
  it('lists committed, edited, staged and new files together', async () => {
    const wt = await newWorktree()
    write(wt.path, 'committed.txt', 'committed\n')
    git(wt.path, 'add', '-A')
    git(wt.path, 'commit', '-qm', 'agent commit')
    write(wt.path, 'a.txt', 'edited\n')
    write(wt.path, 'b.txt', 'staged\n')
    git(wt.path, 'add', 'b.txt')
    write(wt.path, 'src/new file.ts', 'new\n')

    const { files } = await getWorktreeDiff(wt.branch, wt.path)

    expect(files).toEqual(['a.txt', 'b.txt', 'committed.txt', 'src/new file.ts'])
    expect(git(wt.path, 'status', '--porcelain', '-uall')).toBe(
      ' M a.txt\nM  b.txt\n?? "src/new file.ts"\n'
    )
  })

  it("lists the branch's commits when the folder is gone", async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    fs.rmSync(wt.path, { recursive: true, force: true })
    expect((await getWorktreeDiff(wt.branch, wt.path)).files).toEqual(['a.txt'])
  })

  it('is empty for an untouched worktree', async () => {
    const wt = await newWorktree()
    expect(await getWorktreeDiff(wt.branch, wt.path)).toEqual({ files: [] })
  })
})

describe('getWorktreeChurn', () => {
  it('matches git diff --numstat against the branch point, uncommitted edits included', async () => {
    const wt = await newWorktree()
    const base = git(repo, 'merge-base', 'HEAD', wt.branch).trim()
    write(wt.path, 'a.txt', 'one\nTWO\nthree\nfour\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    // The checkout moving on must not count against the worktree.
    write(repo, 'b.txt', 'bee\nmore\n')
    git(repo, 'commit', '-qam', 'diverge')
    // Uncommitted: a modified tracked file plus a staged new one.
    write(wt.path, 'b.txt', '')
    write(wt.path, 'c.txt', 'x\ny\n')
    git(wt.path, 'add', 'c.txt')

    const byHand = git(wt.path, 'diff', '--numstat', base)
      .trim()
      .split('\n')
      .map((l) => l.split('\t').map(Number))
    expect(await getWorktreeChurn(wt.id, repo)).toEqual({
      files: byHand.length,
      additions: byHand.reduce((n, [add]) => n + add, 0),
      deletions: byHand.reduce((n, [, del]) => n + del, 0)
    })
    expect(byHand.length).toBe(3)
  })

  it('counts untracked files too, like Apply does', async () => {
    const wt = await newWorktree()
    write(wt.path, 'new.txt', 'a\nb\n')
    expect(await getWorktreeChurn(wt.id, repo)).toEqual({ files: 1, additions: 2, deletions: 0 })
    expect(git(wt.path, 'status', '--porcelain')).toBe('?? new.txt\n')
  })

  it('is zero for an untouched worktree', async () => {
    const wt = await newWorktree()
    expect(await getWorktreeChurn(wt.id, repo)).toEqual({ files: 0, additions: 0, deletions: 0 })
  })
})

describe('discardWorktreeChanges', () => {
  it('removes the worktree and branch without touching the checkout', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')

    await discardWorktreeChanges(wt.id, { folderPath: repo })

    expect(await worktreeExists(wt.id)).toBe(false)
    expect(git(repo, 'branch', '--list', wt.branch).trim()).toBe('')
    expect(status()).toBe('')
  })

  it('fails with the folder and the reason when git leaves the folder behind', async () => {
    const wt = await newWorktree()
    git(repo, 'worktree', 'lock', wt.path)

    const discard = discardWorktreeChanges(wt.id, { folderPath: repo })
    await expect(discard).rejects.toThrow(wt.path)
    await expect(discard).rejects.toThrow('locked')
    expect(fs.existsSync(wt.path)).toBe(true)
  })

  it('is a no-op when the worktree was already removed', async () => {
    await expect(discardWorktreeChanges('wt-already-gone', { folderPath: repo })).resolves.toBe(
      undefined
    )
  })
})

describe('a worktree with another worktree inside it', { timeout: 20_000 }, () => {
  const innerName = path.join('.claude', 'worktrees', 'inner')

  function nest(parent: string, name: string): string {
    const dir = path.join(parent, '.claude', 'worktrees', name)
    git(parent, 'worktree', 'add', '-q', '-b', `nested/${name}`, dir)
    return dir
  }

  const removals: Record<string, (wt: WorktreeInfo) => Promise<unknown>> = {
    merge: async (wt) => {
      const { tip } = await mergeWorktree(wt.branch, wt.path)
      return removeLandedWorktree(wt.path, wt.branch, tip!)
    },
    apply: (wt) => applyWorktreeToIndex(wt.id, { folderPath: repo }),
    'agent discard': (wt) => removeWorktree(wt.path, wt.branch),
    'chat discard': (wt) => discardWorktreeChanges(wt.id, { folderPath: repo })
  }

  it.each(Object.keys(removals))('%s keeps unsaved work at every depth', async (action) => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'outer\n')
    const inner = nest(wt.path, 'inner')
    const deepest = nest(inner, 'deepest')
    write(inner, 'b.txt', 'inner edit\n')
    write(deepest, 'new.txt', 'deepest file\n')

    // How each action reports it is tested on its own; here only the files count.
    await removals[action](wt).catch(() => {})

    expect(fs.readFileSync(path.join(inner, 'b.txt'), 'utf8')).toBe('inner edit\n')
    expect(fs.readFileSync(path.join(deepest, 'new.txt'), 'utf8')).toBe('deepest file\n')
  })

  it.each(['merge', 'apply'])('%s brings the work over and says what is inside', async (action) => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'outer\n')
    nest(nest(wt.path, 'inner'), 'deepest')

    const result = await removals[action](wt)

    const kept = action === 'apply' ? (result as { kept?: unknown }).kept : result
    const deepestName = path.join(innerName, '.claude', 'worktrees', 'deepest')
    expect(kept).toEqual({
      reason: 'nested-worktrees',
      detail: expect.stringContaining(`: ${innerName}, ${deepestName}.`)
    })
    const landed = fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')
    expect(landed.replace(/\r\n/g, '\n')).toBe('outer\n')
    expect(git(repo, 'branch', '--list', wt.branch).trim()).not.toBe('')
  })

  it('refuses to discard before anything is torn down', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'outer\n')
    nest(wt.path, 'inner')
    const beforeRemove = vi.fn(async () => {})

    await expect(discardWorktreeChanges(wt.id, { folderPath: repo, beforeRemove })).rejects.toThrow(
      innerName
    )

    expect(beforeRemove).not.toHaveBeenCalled()
    expect(fs.readFileSync(path.join(wt.path, 'a.txt'), 'utf8')).toBe('outer\n')
    expect(git(repo, 'branch', '--list', wt.branch).trim()).not.toBe('')
  })

  // A fresh project's `.gitignore` entry is uncommitted, so its worktrees are cut without it.
  it('protects a nested worktree that git does not ignore', async () => {
    git(repo, 'rm', '-q', '.gitignore')
    git(repo, 'commit', '-qm', 'no gitignore')
    const wt = await newWorktree()
    const inner = nest(wt.path, 'inner')
    write(inner, 'new.txt', 'inner file\n')
    await expect(removeWorktree(wt.path, wt.branch)).rejects.toThrow(innerName)
    expect(fs.readFileSync(path.join(inner, 'new.txt'), 'utf8')).toBe('inner file\n')
  })

  it('finds a nested worktree through a symlinked path', async () => {
    const wt = await newWorktree()
    nest(wt.path, 'inner')
    const link = `${repo}-link`
    fs.symlinkSync(repo, link, 'junction')
    try {
      const viaLink = path.join(link, path.relative(repo, wt.path))
      await expect(removeWorktree(viaLink, wt.branch)).rejects.toThrow(innerName)
    } finally {
      fs.unlinkSync(link)
    }
  })

  it.each(Object.keys(removals))('%s works once the nested one is gone', async (action) => {
    const wt = await newWorktree()
    git(repo, 'worktree', 'remove', nest(wt.path, 'removed'))
    // Deleted by hand, so git still lists it.
    fs.rmSync(nest(wt.path, 'stale'), { recursive: true })
    // Shares the start of its path, but is next to it.
    const sibling = `${wt.path}-2`
    git(repo, 'worktree', 'add', '-q', '-b', 'sibling', sibling)

    await removals[action](wt)

    expect(fs.existsSync(wt.path)).toBe(false)
    expect(git(repo, 'branch', '--list', wt.branch).trim()).toBe('')
    expect(fs.existsSync(path.join(sibling, 'a.txt'))).toBe(true)
  })
})

// Git stages a worktree it doesn't ignore as a submodule that has no URL.
describe('nested worktrees that git does not ignore', { timeout: 20_000 }, () => {
  let wt: WorktreeInfo

  const submodules = (dir: string): string[] =>
    [...git(dir, 'ls-files', '-s').matchAll(/^160000 .*\t(.+)$/gm)].map((m) => m[1])
  const bringOver: Record<string, () => Promise<unknown>> = {
    merge: () => mergeWorktree(wt.branch, wt.path),
    apply: () => applyWorktreeToIndex(wt.id, { folderPath: repo })
  }

  beforeEach(async () => {
    git(repo, 'rm', '-q', '.gitignore')
    git(repo, 'commit', '-qm', 'no gitignore')
    wt = await newWorktree()
  })

  function nestAnywhere(): void {
    const inner = path.join(wt.path, '.claude', 'worktrees', 'inner')
    git(wt.path, 'worktree', 'add', '-q', '-b', 'inner', inner)
    git(inner, 'worktree', 'add', '-q', '-b', 'deepest', path.join(inner, 'tmp', 'deepest'))
    git(wt.path, 'worktree', 'add', '-q', '-b', 'odd', path.join(wt.path, 'tools', 'my [tree]'))
  }

  it.each(['merge', 'apply'])('%s leaves them out and brings the rest', async (action) => {
    write(wt.path, 'a.txt', 'committed\n')
    git(wt.path, 'commit', '-qam', 'agent commit')
    nestAnywhere()
    write(wt.path, 'tools/new.txt', 'new\n')

    expect((await getWorktreeDiff(wt.branch, wt.path)).files).toEqual(['a.txt', 'tools/new.txt'])
    expect((await getWorktreeChurn(wt.id, repo)).files).toBe(2)

    await bringOver[action]()

    expect(submodules(repo)).toEqual([])
    expect(git(repo, 'show', ':a.txt')).toBe('committed\n')
    expect(git(repo, 'show', ':tools/new.txt')).toBe('new\n')
  })

  it.each([
    ['merge', 'staged'],
    ['merge', 'committed'],
    ['apply', 'staged'],
    ['apply', 'committed']
  ])('%s leaves out ones the agent already %s', async (action, state) => {
    nestAnywhere()
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'add', '-A')
    if (state === 'committed') git(wt.path, 'commit', '-qm', 'agent commit')
    expect(submodules(wt.path)).toHaveLength(2)
    expect((await getWorktreeDiff(wt.branch, wt.path)).files).toEqual(['a.txt'])

    await bringOver[action]()

    expect(submodules(repo)).toEqual([])
    expect(git(repo, 'show', ':a.txt')).toBe('agent\n')
  })

  it.each([
    ['merge', { success: true, merged: false }],
    ['apply', { ok: true, files: [], kept: { reason: 'nested-worktrees' } }]
  ])('%s finds nothing to bring over when they are all there is', async (action, result) => {
    nestAnywhere()
    const before = head()

    expect((await getWorktreeChanges(wt.id, repo)).files).toEqual([])
    expect(await bringOver[action]()).toMatchObject(result)
    expect(head()).toBe(before)
    expect(git(repo, 'diff', '--cached', '--name-only')).toBe('')
  })

  it.each(['merge', 'apply'])('%s still brings over real submodules', async (action) => {
    const lib = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-lib-')))
    try {
      git(lib, 'init', '-q', '-b', 'main')
      const commitLib = (): string => {
        const author = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
        git(lib, ...author, 'commit', '-q', '--allow-empty', '-m', 'lib')
        return git(lib, 'rev-parse', 'HEAD').trim()
      }
      const addLib = (dir: string, at: string): void => {
        git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', lib, at)
      }
      commitLib()
      addLib(wt.path, 'libs/used')
      git(wt.path, 'commit', '-qm', 'use lib')
      const newer = commitLib()
      git(path.join(wt.path, 'libs', 'used'), 'pull', '-q')
      addLib(wt.path, 'libs/added')
      nestAnywhere()

      expect((await getWorktreeDiff(wt.branch, wt.path)).files).toEqual([
        '.gitmodules',
        'libs/added',
        'libs/used'
      ])
      await bringOver[action]()

      expect(submodules(repo)).toEqual(['libs/added', 'libs/used'])
      expect(git(repo, 'rev-parse', ':libs/used').trim()).toBe(newer)
    } finally {
      fs.rmSync(lib, { recursive: true, force: true })
    }
  })
})

describe('a worktree whose branch was renamed or detached', () => {
  it('is still found by its folder after a rename', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'branch', '-m', 'feat/renamed')
    const changes = await getWorktreeChanges(wt.id, repo)
    expect(changes.missing).toBeUndefined()
    expect(changes.files.map((f) => f.path)).toEqual(['a.txt'])
  })

  it('is still found with a detached HEAD', async () => {
    const wt = await newWorktree()
    git(wt.path, 'checkout', '-q', '--detach')
    write(wt.path, 'a.txt', 'agent\n')
    const changes = await getWorktreeChanges(wt.id, repo)
    expect(changes.missing).toBeUndefined()
    expect(changes.files.map((f) => f.path)).toEqual(['a.txt'])
  })

  it('applies its changes and keeps the renamed branch', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'branch', '-m', 'feat/renamed')
    const result = await applyWorktreeToIndex(wt.id, { folderPath: repo })
    expect(result.ok).toBe(true)
    expect(git(repo, 'diff', '--cached', '--name-only').trim()).toBe('a.txt')
    expect(fs.existsSync(wt.path)).toBe(false)
    expect(git(repo, 'branch', '--list', 'feat/renamed').trim()).toBe('feat/renamed')
  })

  it('discards the worktree and keeps the renamed branch', async () => {
    const wt = await newWorktree()
    git(wt.path, 'branch', '-m', 'feat/renamed')
    await discardWorktreeChanges(wt.id, { folderPath: repo })
    expect(fs.existsSync(wt.path)).toBe(false)
    expect(git(repo, 'branch', '--list', 'feat/renamed').trim()).toBe('feat/renamed')
  })

  // `feat/x` and `feat-x` share a folder name, so only git knows about this rename.
  it.each(['apply', 'discard'])('%s keeps a branch renamed to its folder name', async (action) => {
    const wt = await createWorktree({
      projectPath: repo,
      agentLabel: 'claude',
      terminalId: 't1',
      branchName: 'feat/x'
    })
    expect(path.basename(wt.path)).toBe('feat-x')
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'branch', '-m', 'feat-x')
    if (action === 'apply') await applyWorktreeToIndex(wt.id, { folderPath: repo })
    else await discardWorktreeChanges(wt.id, { folderPath: repo })
    expect(fs.existsSync(wt.path)).toBe(false)
    expect(git(repo, 'branch', '--list', 'feat-x').trim()).toBe('feat-x')
  })

  it('keeps a branch when git no longer records how it began', async () => {
    const wt = await createWorktree({
      projectPath: repo,
      agentLabel: 'claude',
      terminalId: 't1',
      branchName: 'feat/x'
    })
    git(wt.path, 'branch', '-m', 'feat-x')
    git(repo, 'reflog', 'expire', '--expire=now', '--all')
    await discardWorktreeChanges(wt.id, { folderPath: repo })
    expect(git(repo, 'branch', '--list', 'feat-x').trim()).toBe('feat-x')
  })

  it('still deletes a named branch that was not renamed', async () => {
    const wt = await createWorktree({
      projectPath: repo,
      agentLabel: 'claude',
      terminalId: 't1',
      branchName: 'feat/x'
    })
    await discardWorktreeChanges(wt.id, { folderPath: repo })
    expect(git(repo, 'branch', '--list', 'feat*').trim()).toBe('')
  })

  it('is listed only for a caller that names its path', async () => {
    const wt = await newWorktree()
    git(wt.path, 'branch', '-m', 'feat/renamed')
    expect(await worktreeExists(wt.id)).toBe(false)
    const kept = await listWorktrees(repo, [wt.path])
    expect(kept.map((w) => [w.id, w.branch])).toEqual([[wt.id, 'feat/renamed']])
  })

  it('says which branch it is on now', async () => {
    const wt = await newWorktree()
    git(wt.path, 'branch', '-m', 'feat/renamed')
    expect((await getWorktreeChanges(wt.id, repo)).branch).toBe('feat/renamed')
  })

  it('merges and reviews a renamed branch when the caller has the old name', async () => {
    const wt = await newWorktree()
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'commit', '-qam', 'work')
    git(wt.path, 'branch', '-m', 'feat/renamed')
    expect((await getWorktreeDiff(wt.branch, wt.path)).files).toEqual(['a.txt'])
    expect(await mergeWorktree(wt.branch, wt.path)).toMatchObject({ success: true, merged: true })
    expect(git(repo, 'show', 'HEAD:a.txt')).toBe('agent\n')
  })

  // "Nothing to merge" makes the caller delete the worktree, and these commits have no branch.
  it('merges and reviews commits on a detached HEAD', async () => {
    const wt = await newWorktree()
    git(wt.path, 'checkout', '-q', '--detach')
    write(wt.path, 'a.txt', 'agent\n')
    git(wt.path, 'commit', '-qam', 'work')
    expect((await getWorktreeDiff('', wt.path)).files).toEqual(['a.txt'])
    expect(await mergeWorktree('', wt.path)).toMatchObject({ success: true, merged: true })
    expect(git(repo, 'show', 'HEAD:a.txt')).toBe('agent\n')
  })

  it('is missing once its folder is deleted', async () => {
    const wt = await newWorktree()
    fs.rmSync(wt.path, { recursive: true, force: true })
    expect(await getWorktreeChanges(wt.id, repo)).toEqual({ files: [], missing: true })
  })
})

describe('stageOwnedFile (DiffTab Apply)', () => {
  it('stages an applied file in the repo that owns it', async () => {
    write(repo, 'a.txt', 'applied\n')
    expect(await stageOwnedFile(path.join(repo, 'a.txt'))).toBe(true)
    expect(status()).toBe('M  a.txt\n')
  })

  it('stages in a worktree, not the checkout, when the file lives there', async () => {
    const wt = await newWorktree()
    write(wt.path, 'b.txt', 'in worktree\n')
    expect(await stageOwnedFile(path.join(wt.path, 'b.txt'))).toBe(true)
    expect(git(wt.path, 'status', '--porcelain')).toBe('M  b.txt\n')
    expect(status()).toBe('')
  })

  it('is a no-op for an ignored file', async () => {
    write(repo, '.claude/worktrees/x.txt', 'ignored\n')
    expect(await stageOwnedFile(path.join(repo, '.claude/worktrees/x.txt'))).toBe(false)
    expect(status()).toBe('')
  })

  it('is a no-op outside any repo', async () => {
    const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-plain-')))
    try {
      showOnlyFolder(plain)
      write(plain, 'f.txt', 'x\n')
      expect(await stageOwnedFile(path.join(plain, 'f.txt'))).toBe(false)
    } finally {
      fs.rmSync(plain, { recursive: true, force: true })
    }
  })
})

describe('initProjectRepo (WS24-12)', () => {
  let plain: string

  beforeEach(() => {
    plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-plain-')))
  })

  afterEach(() => {
    fs.rmSync(plain, { recursive: true, force: true })
  })

  it('initializes a plain folder with a default .gitignore and an initial commit', async () => {
    write(plain, 'index.js', 'hi\n')
    write(plain, 'node_modules/dep/index.js', 'dep\n')
    expect(await isGitWorkTree(plain)).toBe(false)

    await initProjectRepo(plain)

    expect(await isGitWorkTree(plain)).toBe(true)
    const tracked = git(plain, 'ls-files').trim().split('\n')
    expect(tracked).toEqual(['.gitignore', 'index.js'])
    expect(fs.readFileSync(path.join(plain, '.gitignore'), 'utf8')).toContain('.claude/worktrees/')
    expect(git(plain, 'status', '--porcelain')).toBe('')
  })

  it('keeps an existing .gitignore, adding only the worktrees entry', async () => {
    write(plain, '.gitignore', 'secret.txt\n')
    write(plain, 'secret.txt', 'x\n')
    write(plain, 'node_modules/dep.js', 'kept\n')

    await initProjectRepo(plain)

    const ignore = fs.readFileSync(path.join(plain, '.gitignore'), 'utf8')
    expect(ignore).toContain('secret.txt')
    expect(ignore).not.toContain('node_modules/')
    expect(git(plain, 'ls-files').trim().split('\n')).toEqual(['.gitignore', 'node_modules/dep.js'])
  })

  it('leaves a folder that can host a worktree', async () => {
    write(plain, 'a.txt', 'a\n')
    await initProjectRepo(plain)
    showOnlyFolder(plain)
    const wt = await createWorktree({ projectPath: plain, agentLabel: 'claude', terminalId: 't' })
    expect(fs.existsSync(path.join(wt.path, 'a.txt'))).toBe(true)
  })
})

describe('createWorktree custom branchName & folderPath (WS50-4)', () => {
  it('creates a named worktree recognized by listWorktrees and deduplicates collisions', async () => {
    const first = await createWorktree({
      projectPath: repo,
      agentLabel: 'claude',
      terminalId: 't1',
      branchName: 'feat/PROJ-123-add-pagination'
    })
    expect(first.branch).toBe('feat/PROJ-123-add-pagination')
    expect(first.id).toBe('feat-PROJ-123-add-pagination')
    expect(first.path).toBe(path.join(repo, '.claude', 'worktrees', 'feat-PROJ-123-add-pagination'))

    const second = await createWorktree({
      projectPath: repo,
      agentLabel: 'claude',
      terminalId: 't2',
      branchName: 'feat/PROJ-123-add-pagination'
    })
    expect(second.branch).toBe('feat/PROJ-123-add-pagination-2')
    expect(second.id).toBe('feat-PROJ-123-add-pagination-2')

    const listed = await listWorktrees(repo)
    expect(listed.map((w) => w.branch)).toEqual(
      expect.arrayContaining(['feat/PROJ-123-add-pagination', 'feat/PROJ-123-add-pagination-2'])
    )
  })

  it('creates the worktree inside folderPath rather than the active repo (multi-repo)', async () => {
    const secondRepo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wt-2-')))
    try {
      git(secondRepo, 'init', '-q', '-b', 'main')
      git(secondRepo, 'config', 'user.email', 'test@example.com')
      git(secondRepo, 'config', 'user.name', 'Test')
      write(secondRepo, 'api.ts', 'export const ok = true\n')
      write(secondRepo, '.gitignore', '.claude/worktrees/\n')
      git(secondRepo, 'add', '-A')
      git(secondRepo, 'commit', '-qm', 'init api')

      const wt = await createWorktree({
        projectPath: repo,
        folderPath: secondRepo,
        agentLabel: 'claude',
        terminalId: 't3',
        branchName: 'feat/API-9-health'
      })

      expect(wt.branch).toBe('feat/API-9-health')
      expect(wt.path).toBe(path.join(secondRepo, '.claude', 'worktrees', 'feat-API-9-health'))
      expect(fs.existsSync(path.join(wt.path, 'api.ts'))).toBe(true)
      expect((await listWorktrees(secondRepo)).map((w) => w.branch)).toContain('feat/API-9-health')
      expect((await listWorktrees(repo)).map((w) => w.branch)).not.toContain('feat/API-9-health')
    } finally {
      fs.rmSync(secondRepo, { recursive: true, force: true })
    }
  })
})
