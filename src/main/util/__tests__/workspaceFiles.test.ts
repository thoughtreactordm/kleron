import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { placeWorkspaceFiles } from '../workspaceFiles'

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
