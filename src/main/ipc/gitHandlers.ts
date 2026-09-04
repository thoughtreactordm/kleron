import { ipcMain } from 'electron'
import { createGit, getGit } from '../git/gitService'
import type { GitRef, GitRefType, RawGraphCommit } from '../../shared/gitGraph'

function assertSafeRef(name: string): string {
  if (/^-/.test(name)) throw new Error('Unsafe ref: starts with dash')
  if (/[\p{Cc}\s]/u.test(name))
    throw new Error('Unsafe ref: contains control or whitespace characters')
  return name
}

function parseDecoration(deco: string): GitRef[] {
  if (!deco) return []
  const refs: GitRef[] = []
  for (const raw of deco.split(',')) {
    const entry = raw.trim()
    if (!entry) continue
    if (entry.startsWith('HEAD -> ')) {
      const name = entry.slice('HEAD -> '.length).trim()
      refs.push({ name: 'HEAD', type: 'head' })
      if (name) refs.push({ name, type: 'branch' })
      continue
    }
    if (entry === 'HEAD') {
      refs.push({ name: 'HEAD', type: 'head' })
      continue
    }
    if (entry.startsWith('tag: ')) {
      refs.push({ name: entry.slice('tag: '.length).trim(), type: 'tag' })
      continue
    }
    const type: GitRefType = entry.includes('/') ? 'remote' : 'branch'
    refs.push({ name: entry, type })
  }
  return refs
}

function parseGraphLog(raw: string): RawGraphCommit[] {
  if (!raw) return []
  const commits: RawGraphCommit[] = []
  for (const line of raw.split('\n')) {
    if (!line) continue
    const parts = line.split('\x00')
    if (parts.length < 6) continue
    const [hash, parentsField, deco, author, date, subject] = parts
    commits.push({
      hash,
      parents: parentsField ? parentsField.split(' ').filter(Boolean) : [],
      refs: parseDecoration(deco),
      author,
      date,
      subject
    })
  }
  return commits
}

/**
 * Parse `git status --porcelain=v1 --ignored=traditional` output into the
 * `{ filepath, status }` entries the Explorer decoration feed consumes.
 * Trailing-slash entries are collapsed ignored directories, kept verbatim so
 * the renderer can prefix-test them (see the git store). Shared by the
 * single-repo `git:fileStatuses` and the multi-root `git:statusesForRoots`.
 */
function parseFileStatuses(output: string): { filepath: string; status: string }[] {
  const result: { filepath: string; status: string }[] = []
  for (const line of output.split('\n')) {
    if (line.length < 3) continue
    const x = line[0]
    const y = line[1]
    const filepath = line
      .slice(3)
      .replace(/^"(.*)"$/, '$1')
      .trim()
    if (!filepath) continue
    let status: string
    if (x === '?' && y === '?') {
      status = 'untracked'
    } else if (x === '!' && y === '!') {
      status = 'ignored'
    } else if (x === 'A') {
      status = 'new'
    } else if (x === 'M' && (y === ' ' || y === 'M')) {
      status = 'staged_modified'
    } else if (x === ' ' && y === 'M') {
      status = 'modified'
    } else {
      continue
    }
    result.push({ filepath, status })
  }
  return result
}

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
      // A path that doesn't exist at this ref (untracked or newly-added file) has
      // no previous version — that's an empty diff base, not an error. `git show`
      // exits non-zero for those, so swallow it instead of throwing per poll.
      try {
        return await getGit().show([`${assertSafeRef(ref)}:${filepath}`])
      } catch {
        return ''
      }
    }
  )

  // Returns the full SHA of HEAD, or null if the repo has no commits yet.
  ipcMain.handle('git:headSha', async () => {
    try {
      return (await getGit().revparse(['HEAD'])).trim()
    } catch {
      return null
    }
  })

  ipcMain.handle('git:diffNames', async (_e, { ref }: { ref: string }) => {
    const g = getGit()
    const status = await g.status()
    // git diff <ref> compares working tree to ref — catches uncommitted changes.
    // git diff <ref> HEAD compares ref to current HEAD — catches committed changes.
    // We union both so we capture changes regardless of whether the agent committed.
    let modified: string[] = []
    try {
      const safeRef = assertSafeRef(ref)
      const [wtDiff, commitDiff] = await Promise.all([
        g.diff(['--name-only', safeRef]),
        g.diff(['--name-only', safeRef, 'HEAD'])
      ])
      modified = [
        ...wtDiff.trim().split('\n').filter(Boolean),
        ...commitDiff.trim().split('\n').filter(Boolean)
      ]
    } catch {
      // ref doesn't exist (no commits yet) — fall through with empty list
    }
    // Untracked files (new files the agent created but didn't commit)
    const untracked = [...status.not_added, ...status.created]
    return [...new Set([...modified, ...untracked])]
  })

  ipcMain.handle('git:stage', async (_e, { filepath }: { filepath: string }) => {
    await getGit().add(['--', filepath])
  })

  ipcMain.handle('git:unstage', async (_e, { filepath }: { filepath: string }) => {
    await getGit().reset(['HEAD', '--', filepath])
  })

  ipcMain.handle('git:commit', async (_e, { message }: { message: string }) => {
    await getGit().commit(message)
  })

  // Amend the previous commit, folding in currently-staged changes. A non-empty
  // message rewrites the commit subject; an empty one keeps it (`--no-edit`).
  ipcMain.handle('git:amendCommit', async (_e, { message }: { message?: string }) => {
    const g = getGit()
    if (message && message.trim()) {
      await g.commit(message.trim(), undefined, { '--amend': null })
    } else {
      await g.raw(['commit', '--amend', '--no-edit'])
    }
  })

  ipcMain.handle('git:push', async () => {
    const g = getGit()
    const status = await g.status()
    if (!status.tracking) {
      const branch = status.current ?? 'HEAD'
      await g.push(['--set-upstream', 'origin', branch])
    } else {
      await g.push()
    }
  })

  ipcMain.handle('git:pull', async () => {
    await getGit().pull()
  })

  ipcMain.handle('git:fetch', async () => {
    await getGit().fetch()
  })

  ipcMain.handle('git:merge', async (_e, { branch }: { branch: string }) => {
    await getGit().merge([assertSafeRef(branch)])
  })

  ipcMain.handle('git:rebase', async (_e, { branch }: { branch: string }) => {
    await getGit().rebase([assertSafeRef(branch)])
  })

  ipcMain.handle(
    'git:graphLog',
    async (_e, opts: { maxCount?: number; allBranches?: boolean } = {}) => {
      const maxCount = opts.maxCount ?? 200
      const allBranches = opts.allBranches ?? true
      const args = [
        'log',
        '--topo-order',
        `--max-count=${maxCount}`,
        '--pretty=format:%H%x00%P%x00%D%x00%an%x00%cI%x00%s'
      ]
      if (allBranches) args.push('--all')
      const raw = await getGit().raw(args)
      return parseGraphLog(raw)
    }
  )

  ipcMain.handle('git:log', async (_e, { maxCount }: { maxCount?: number } = {}) => {
    const log = await getGit().log({ maxCount: maxCount ?? 20 })
    return log.all.map((c) => ({
      hash: c.hash.slice(0, 7),
      fullHash: c.hash,
      message: c.message,
      date: c.date,
      refs: c.refs
    }))
  })

  ipcMain.handle('git:remoteUrl', async () => {
    try {
      const remotes = await getGit().getRemotes(true)
      const origin = remotes.find((r) => r.name === 'origin')
      return origin?.refs?.fetch ?? null
    } catch {
      return null
    }
  })

  ipcMain.handle('git:fileStatuses', async () => {
    try {
      // `--ignored` is required for git to emit `!!` lines at all. Its
      // `traditional` mode (the default, pinned explicitly because the
      // behaviour is load-bearing) collapses a wholly-ignored directory to a
      // single `node_modules/` entry instead of listing every file under it —
      // cheap to compute, and exactly the shape the tree needs to dim a folder
      // at its own row. Trailing-slash entries are therefore directories.
      const output = await getGit().raw(['status', '--porcelain=v1', '--ignored=traditional'])
      return parseFileStatuses(output)
    } catch {
      return []
    }
  })

  // WS19-12: cheap per-root status feed for the Explorer's multi-root decoration.
  // Git stays pinned to one active repo (branches/log/ahead-behind), but every
  // root's tree still needs colours and ignored dimming, so this runs the same
  // cheap `git status` against each root via an ephemeral instance — no log, no
  // branches, no ahead/behind. Non-repo or unreadable roots resolve to [].
  ipcMain.handle('git:statusesForRoots', async (_e, roots: string[]) => {
    const result: Record<string, { filepath: string; status: string }[]> = {}
    await Promise.all(
      (roots ?? []).map(async (root) => {
        try {
          const output = await createGit(root).raw([
            'status',
            '--porcelain=v1',
            '--ignored=traditional'
          ])
          result[root] = parseFileStatuses(output)
        } catch {
          result[root] = []
        }
      })
    )
    return result
  })

  // WS19-16: cheap per-root branch + dirty summary for the Picker's Folders rows.
  // Like git:statusesForRoots, git stays pinned to one active repo, but each
  // folder row wants its own branch label and dirty dot. Runs an ephemeral
  // instance per root; non-repo or unreadable roots resolve to null branch.
  ipcMain.handle('git:branchesForRoots', async (_e, roots: string[]) => {
    const result: Record<string, { branch: string | null; dirty: boolean }> = {}
    await Promise.all(
      (roots ?? []).map(async (root) => {
        try {
          const status = await createGit(root).status()
          result[root] = { branch: status.current ?? 'HEAD', dirty: !status.isClean() }
        } catch {
          result[root] = { branch: null, dirty: false }
        }
      })
    )
    return result
  })

  ipcMain.handle('git:branches', async () => {
    const output = await getGit().raw(['branch', '-a'])
    const local: string[] = []
    const remote: string[] = []
    for (const line of output.split('\n')) {
      const name = line.replace(/^\*?\s+/, '').trim()
      if (!name) continue
      if (name.startsWith('remotes/')) {
        const stripped = name.replace(/^remotes\/origin\//, '')
        if (stripped === 'HEAD' || stripped.includes('->')) continue
        remote.push(stripped)
      } else {
        local.push(name)
      }
    }
    return { local, remote }
  })

  ipcMain.handle(
    'git:createBranch',
    async (_e, { name, checkout }: { name: string; checkout?: boolean }) => {
      assertSafeRef(name)
      if (checkout) {
        await getGit().checkoutLocalBranch(name)
      } else {
        await getGit().branch([name])
      }
    }
  )

  ipcMain.handle('git:checkoutBranch', async (_e, { name }: { name: string }) => {
    await getGit().checkout(assertSafeRef(name))
  })

  ipcMain.handle('git:unpushedCount', async () => {
    try {
      const g = getGit()
      const status = await g.status()
      const branch = status.current ?? 'HEAD'
      const output = await g.raw(['rev-list', '--count', `origin/${branch}..${branch}`])
      return parseInt(output.trim(), 10) || 0
    } catch {
      return 0
    }
  })

  ipcMain.handle('git:fileStatus', async () => {
    const status = await getGit().status()
    const staged = status.files
      .filter((f) => f.index !== ' ' && f.index !== '?')
      .map((f) => ({ path: f.path, status: f.index }))
    const unstaged = status.files
      .filter((f) => f.working_dir !== ' ' && f.working_dir !== '?')
      .map((f) => ({ path: f.path, status: f.working_dir }))
    const untracked = status.files
      .filter((f) => f.index === '?' && f.working_dir === '?')
      .map((f) => f.path)
    return { staged, unstaged, untracked }
  })

  ipcMain.handle('git:stagedDiff', async () => {
    return getGit().diff(['--cached'])
  })

  ipcMain.handle('git:diffPatch', async (_e, { ref, cwd }: { ref: string; cwd?: string }) => {
    const g = cwd ? createGit(cwd) : getGit()
    const safeRef = assertSafeRef(ref)
    const summary = await g.diffSummary([safeRef])
    if (summary.files.length === 0) return []
    const files = await Promise.all(
      summary.files
        .filter((f) => !f.binary)
        .map(async (f) => ({
          filePath: f.file,
          patch: await g.diff([safeRef, '--', f.file]),
          additions: f.insertions,
          deletions: f.deletions
        }))
    )
    return files.filter((f) => f.patch)
  })

  ipcMain.handle('git:hasUpstream', async () => {
    const git = getGit()
    const status = await git.status()
    return status.tracking !== null
  })

  ipcMain.handle('git:aheadBehind', async () => {
    const git = getGit()
    const status = await git.status()
    return { ahead: status.ahead, behind: status.behind }
  })

  ipcMain.handle('git:stash', async () => {
    const git = getGit()
    await git.stash()
  })

  ipcMain.handle('git:stashPop', async () => {
    const git = getGit()
    await git.stash(['pop'])
  })

  ipcMain.handle('git:discardAll', async () => {
    const git = getGit()
    await git.checkout(['.'])
  })

  ipcMain.handle('git:discardFile', async (_e, { filepath }: { filepath: string }) => {
    const git = getGit()
    const status = await git.status()
    const file = status.files.find((f) => f.path === filepath)
    if (file?.index === 'A' && (file.working_dir === ' ' || file.working_dir === '')) {
      // Newly staged file with no working-tree changes: just unstage it
      await git.reset(['HEAD', '--', filepath])
    } else {
      // Restore to HEAD — discards staged changes and working-tree changes
      await git.checkout(['HEAD', '--', filepath])
    }
  })
}
