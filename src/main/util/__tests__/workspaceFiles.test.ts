import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import {
  appendToGitignore,
  applyBoardGitExclude,
  migrateBoardToLocal,
  placeWorkspaceFiles,
  probeKanbanGitStatus
} from '../workspaceFiles'
import { KANBAN_LOCAL_GIT_ENTRIES, KLERON_ALL_GIT_ENTRY } from '../../../shared/kanban'

const HOOKS = '.agents/hooks.json'
const MARK = 'shell-gate.cjs'
const ours = (n: number): string => `{"command": "/x/${n}/${MARK}"}`

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kleron-wsfiles-'))
  execFileSync('git', ['init', '-q'], { cwd: dir })
  return dir
}

const exclude = (dir: string): string => readFileSync(join(dir, '.git/info/exclude'), 'utf-8')

describe('placeWorkspaceFiles', () => {
  it('writes the file, hides its folder from git once, and removes both on close', async () => {
    const dir = repo()
    const remove = await placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)
    expect(readFileSync(join(dir, HOOKS), 'utf-8')).toBe(ours(1))
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir }).toString()).toBe('')
    await remove()
    expect(existsSync(join(dir, '.agents'))).toBe(false)
    const again = await placeWorkspaceFiles(dir, { [HOOKS]: ours(2) }, MARK)
    await again()
    expect(
      exclude(dir)
        .split('\n')
        .filter((l) => l === '.agents/')
    ).toHaveLength(1)
  })

  it('writes into the shared exclude file from a linked worktree', async () => {
    const dir = repo()
    execFileSync(
      'git',
      ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-q', '--allow-empty', '-m', 'x'],
      {
        cwd: dir
      }
    )
    const wt = join(dir, '..', `${dir.split(/[\\/]/).pop()}-wt`)
    execFileSync('git', ['worktree', 'add', '-q', wt], { cwd: dir })
    const remove = await placeWorkspaceFiles(wt, { [HOOKS]: ours(1) }, MARK)
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: wt }).toString()).toBe('')
    await remove()
    expect(exclude(dir)).toContain('.agents/')
  })

  it("refuses to replace the user's own file, and leaves it alone", async () => {
    const dir = repo()
    mkdirSync(join(dir, '.agents'))
    writeFileSync(join(dir, HOOKS), '{"mine": {}}')
    await expect(placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)).rejects.toThrow(
      /not Kleron's/
    )
    expect(readFileSync(join(dir, HOOKS), 'utf-8')).toBe('{"mine": {}}')
  })

  it("replaces an ended run's leftover but not a live run's file", async () => {
    const dir = repo()
    mkdirSync(join(dir, '.agents'))
    writeFileSync(join(dir, HOOKS), ours(0))
    const remove = await placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)
    await expect(placeWorkspaceFiles(dir, { [HOOKS]: ours(2) }, MARK)).rejects.toThrow(
      /another Kleron run/
    )
    expect(readFileSync(join(dir, HOOKS), 'utf-8')).toBe(ours(1))
    await remove()
    expect(existsSync(join(dir, HOOKS))).toBe(false)
  })

  it('shares a live file with a run that writes the same content, until the last one ends', async () => {
    const dir = repo()
    const [first, second] = await Promise.all([
      placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK),
      placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)
    ])
    await first()
    expect(readFileSync(join(dir, HOOKS), 'utf-8')).toBe(ours(1))
    await second()
    expect(existsSync(join(dir, HOOKS))).toBe(false)
  })

  it("a sharer of a run refused by the user's file is refused too", async () => {
    const dir = repo()
    mkdirSync(join(dir, '.agents'))
    writeFileSync(join(dir, HOOKS), '{"mine": {}}')
    const results = await Promise.allSettled([
      placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK),
      placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)
    ])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(readFileSync(join(dir, HOOKS), 'utf-8')).toBe('{"mine": {}}')
  })

  it('keeps a file changed since it was written', async () => {
    const dir = repo()
    const remove = await placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)
    writeFileSync(join(dir, HOOKS), '{"edited": true}')
    await remove()
    expect(readFileSync(join(dir, HOOKS), 'utf-8')).toBe('{"edited": true}')
  })

  it('works outside a git repo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kleron-wsfiles-'))
    const remove = await placeWorkspaceFiles(dir, { [HOOKS]: ours(1) }, MARK)
    expect(existsSync(join(dir, HOOKS))).toBe(true)
    await remove()
    expect(existsSync(join(dir, '.agents'))).toBe(false)
  })
})

function gitCommitAll(dir: string, message = 'init'): void {
  execFileSync('git', ['add', '-A'], { cwd: dir })
  execFileSync(
    'git',
    ['-c', 'user.email=test@kleron.dev', '-c', 'user.name=Test', 'commit', '-q', '-m', message],
    { cwd: dir }
  )
}

function seedKleronFiles(dir: string): void {
  mkdirSync(join(dir, '.kleron/board'), { recursive: true })
  mkdirSync(join(dir, '.kleron/wiki'), { recursive: true })
  writeFileSync(join(dir, '.kleron/board.json'), '{"version":5,"columns":[]}\n')
  writeFileSync(join(dir, '.kleron/board/01CARD-sample.md'), '---\ntitle: Sample\n---\n')
  writeFileSync(join(dir, '.kleron/workstreams.json'), '{"version":2,"workstreams":[]}\n')
  writeFileSync(join(dir, '.kleron/checks.json'), '{"checks":[]}\n')
  writeFileSync(join(dir, '.kleron/wiki/spec.md'), '# Spec\n')
}

describe('local board git exclude & migration helpers', () => {
  it('appendToGitignore creates and appends idempotently', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kleron-gitignore-'))
    await appendToGitignore(dir, KANBAN_LOCAL_GIT_ENTRIES)
    await appendToGitignore(dir, KANBAN_LOCAL_GIT_ENTRIES)
    const content = readFileSync(join(dir, '.gitignore'), 'utf-8')
    expect(content).toBe(`${KANBAN_LOCAL_GIT_ENTRIES.join('\n')}\n`)

    // Appends cleanly even when an existing .gitignore lacks a trailing newline.
    writeFileSync(join(dir, '.gitignore'), 'node_modules/')
    await appendToGitignore(dir, ['.kleron/board/', 'node_modules/'])
    expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).toBe('node_modules/\n.kleron/board/\n')
  })

  it('applyBoardGitExclude writes to .git/info/exclude by default and keeps checks/wiki independent', async () => {
    const dir = repo()
    const written = await applyBoardGitExclude(dir, 'exclude')
    expect(written).toEqual([...KANBAN_LOCAL_GIT_ENTRIES])

    seedKleronFiles(dir)
    const status = execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: dir }).toString()
    expect(status).not.toContain('.kleron/board.json')
    expect(status).not.toContain('.kleron/board/')
    expect(status).not.toContain('.kleron/workstreams.json')
    // checks.json and wiki/ remain visible to git by default
    expect(status).toContain('.kleron/checks.json')
    expect(status).toContain('.kleron/wiki/spec.md')
  })

  it('applyBoardGitExclude supports .gitignore and wholesale .kleron/ toggle', async () => {
    const dir = repo()
    await applyBoardGitExclude(dir, 'gitignore')
    expect(readFileSync(join(dir, '.gitignore'), 'utf-8')).toBe(
      `${KANBAN_LOCAL_GIT_ENTRIES.join('\n')}\n`
    )

    const strictDir = repo()
    const entries = await applyBoardGitExclude(strictDir, 'exclude', { excludeAllKleron: true })
    expect(entries).toEqual([KLERON_ALL_GIT_ENTRY])
    seedKleronFiles(strictDir)
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: strictDir }).toString()).toBe('')
  })

  it('applyBoardGitExclude is a no-op for tracked mode and non-git folders', async () => {
    const gitDir = repo()
    expect(await applyBoardGitExclude(gitDir, 'tracked')).toEqual([])
    expect(existsSync(join(gitDir, '.gitignore'))).toBe(false)
    expect(exclude(gitDir)).not.toContain('.kleron/')

    const plainDir = mkdtempSync(join(tmpdir(), 'kleron-nongit-'))
    expect(await applyBoardGitExclude(plainDir, 'exclude')).toEqual([])
    expect(await applyBoardGitExclude(plainDir, 'gitignore')).toEqual([])
    expect(existsSync(join(plainDir, '.gitignore'))).toBe(false)
  })

  it('probeKanbanGitStatus reports non-git, excluded, and tracked board states accurately', async () => {
    const plainDir = mkdtempSync(join(tmpdir(), 'kleron-nongit-probe-'))
    expect(await probeKanbanGitStatus(plainDir)).toEqual({
      inGitRepo: false,
      trackedFiles: [],
      excludedBy: null
    })

    const excludedDir = repo()
    await applyBoardGitExclude(excludedDir, 'exclude')
    expect(await probeKanbanGitStatus(excludedDir)).toEqual({
      inGitRepo: true,
      trackedFiles: [],
      excludedBy: 'exclude'
    })

    const gitignoreDir = repo()
    await applyBoardGitExclude(gitignoreDir, 'gitignore')
    expect(await probeKanbanGitStatus(gitignoreDir)).toEqual({
      inGitRepo: true,
      trackedFiles: [],
      excludedBy: 'gitignore'
    })

    const trackedDir = repo()
    seedKleronFiles(trackedDir)
    gitCommitAll(trackedDir)
    const tracked = await probeKanbanGitStatus(trackedDir)
    expect(tracked.inGitRepo).toBe(true)
    expect(tracked.excludedBy).toBeNull()
    expect(tracked.trackedFiles.sort()).toEqual([
      '.kleron/board.json',
      '.kleron/board/01CARD-sample.md',
      '.kleron/workstreams.json'
    ])
  })

  it('migrateBoardToLocal untracks board files via git rm --cached without deleting files on disk', async () => {
    const dir = repo()
    seedKleronFiles(dir)
    gitCommitAll(dir)

    const result = await migrateBoardToLocal(dir, { target: 'exclude' })
    expect(result.target).toBe('exclude')
    expect(result.excludedEntries).toEqual([...KANBAN_LOCAL_GIT_ENTRIES])
    expect(result.untrackedFiles.sort()).toEqual([
      '.kleron/board.json',
      '.kleron/board/01CARD-sample.md',
      '.kleron/workstreams.json'
    ])

    // Files remain intact on disk
    expect(existsSync(join(dir, '.kleron/board.json'))).toBe(true)
    expect(existsSync(join(dir, '.kleron/board/01CARD-sample.md'))).toBe(true)
    expect(existsSync(join(dir, '.kleron/workstreams.json'))).toBe(true)

    // Board files are no longer tracked; checks.json and wiki remain tracked
    const trackedAfter = execFileSync('git', ['ls-files'], { cwd: dir })
      .toString()
      .trim()
      .split('\n')
      .sort()
    expect(trackedAfter).toEqual(['.kleron/checks.json', '.kleron/wiki/spec.md'])

    const probe = await probeKanbanGitStatus(dir)
    expect(probe).toEqual({
      inGitRepo: true,
      trackedFiles: [],
      excludedBy: 'exclude'
    })

    // Committing the index removals leaves a completely clean working tree
    execFileSync(
      'git',
      ['-c', 'user.email=test@kleron.dev', '-c', 'user.name=Test', 'commit', '-q', '-m', 'untrack'],
      { cwd: dir }
    )
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: dir }).toString()).toBe('')
  })

  it('migrateBoardToLocal rejects non-git folders', async () => {
    const plainDir = mkdtempSync(join(tmpdir(), 'kleron-nongit-migrate-'))
    await expect(migrateBoardToLocal(plainDir, { target: 'exclude' })).rejects.toThrow(
      /not a git repository/i
    )
  })
})
