import { execFileSync, spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { prepareJobWorktree } from '../jobWorktree'
import {
  familiarOfBranch,
  installSquadHooks,
  releaseSquadHooks,
  squadWorktreeOf
} from '../squadHooks'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** A push's exit code and stderr, without throwing. */
function push(cwd: string, ...args: string[]): { ok: boolean; stderr: string } {
  const r = spawnSync('git', ['push', '-q', ...args], { cwd, encoding: 'utf8' })
  return { ok: r.status === 0, stderr: r.stderr }
}

const remoteHas = (remote: string, ref: string): boolean =>
  spawnSync('git', ['rev-parse', '--verify', '--quiet', ref], { cwd: remote }).status === 0

describe('squad worktree hooks (R3): the pre-push hook', () => {
  let tmp: string
  let repo: string
  let remote: string
  let wt: string

  beforeEach(async () => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'squad-hooks-')))
    remote = path.join(tmp, 'remote.git')
    repo = path.join(tmp, 'repo')
    git(tmp, 'init', '-q', '--bare', '-b', 'main', remote)
    git(tmp, 'init', '-q', '-b', 'main', repo)
    git(repo, 'config', 'user.email', 'test@example.com')
    git(repo, 'config', 'user.name', 'Test')
    fs.writeFileSync(path.join(repo, 'README.md'), 'hi\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'init')
    git(repo, 'remote', 'add', 'origin', remote)
    git(repo, 'push', '-q', 'origin', 'main')
    wt = (await prepareJobWorktree(repo, 'pip/ws9-4-dock-tabs')).path
    fs.writeFileSync(path.join(wt, 'work.txt'), 'job\n')
    git(wt, 'add', '.')
    git(wt, 'commit', '-q', '-m', 'job work')
  })

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it("pushes the Familiar's own branch", () => {
    expect(push(wt, 'origin', 'pip/ws9-4-dock-tabs')).toMatchObject({ ok: true })
    expect(push(wt, 'origin', 'HEAD:pip/another')).toMatchObject({ ok: true })
    expect(remoteHas(remote, 'refs/heads/pip/ws9-4-dock-tabs')).toBe(true)
  })

  it('refuses main, and says why', () => {
    const out = push(wt, 'origin', 'HEAD:main')
    expect(out.ok).toBe(false)
    expect(out.stderr).toMatch(/refs\/heads\/main is outside refs\/heads\/pip\//)
    expect(out.stderr).toMatch(/say in your result/)
    expect(git(remote, 'log', '-1', '--format=%s', 'main')).toBe('init')
  })

  it("refuses another Familiar's prefix, tags and other ref namespaces", () => {
    expect(push(wt, 'origin', 'HEAD:orin/notes').ok).toBe(false)
    expect(push(wt, 'origin', 'HEAD:refs/heads/pippin/x').ok).toBe(false)
    git(wt, 'tag', 'v1')
    expect(push(wt, 'origin', 'v1').ok).toBe(false)
    expect(remoteHas(remote, 'refs/heads/orin/notes')).toBe(false)
  })

  it('refuses a force push that rewrites its own branch', () => {
    expect(push(wt, 'origin', 'pip/ws9-4-dock-tabs').ok).toBe(true)
    git(wt, 'commit', '-q', '--amend', '-m', 'rewritten')
    const out = push(wt, '--force', 'origin', 'pip/ws9-4-dock-tabs')
    expect(out.ok).toBe(false)
    expect(out.stderr).toMatch(/force push/)
    expect(git(remote, 'log', '-1', '--format=%s', 'pip/ws9-4-dock-tabs')).toBe('job work')
  })

  it('refuses --delete, even of its own branch', () => {
    expect(push(wt, 'origin', 'pip/ws9-4-dock-tabs').ok).toBe(true)
    const out = push(wt, '--delete', 'origin', 'pip/ws9-4-dock-tabs')
    expect(out.ok).toBe(false)
    expect(out.stderr).toMatch(/deletes/)
    expect(remoteHas(remote, 'refs/heads/pip/ws9-4-dock-tabs')).toBe(true)
  })

  it('leaves the main checkout alone', () => {
    fs.writeFileSync(path.join(repo, 'more.txt'), 'x\n')
    git(repo, 'add', '.')
    git(repo, 'commit', '-q', '-m', 'owner work')
    expect(push(repo, 'origin', 'main').ok).toBe(true)
  })

  it("still runs the project's own hooks, its pre-push after the squad check", () => {
    const hooks = path.join(repo, '.git', 'hooks')
    const log = path.join(tmp, 'ran.log')
    for (const name of ['pre-commit', 'pre-push']) {
      fs.writeFileSync(
        path.join(hooks, name),
        `#!/bin/sh\necho ${name} >> '${log}'\n${name === 'pre-push' ? 'cat >> ' + `'${log}'` + '\n' : ''}`,
        { mode: 0o755 }
      )
    }
    fs.writeFileSync(path.join(wt, 'b.txt'), 'b\n')
    git(wt, 'add', '.')
    git(wt, 'commit', '-q', '-m', 'b')
    expect(push(wt, 'origin', 'HEAD:main').ok).toBe(false)
    expect(fs.readFileSync(log, 'utf8')).toBe('pre-commit\n')
    expect(push(wt, 'origin', 'pip/ws9-4-dock-tabs').ok).toBe(true)
    // The project's pre-push got the same ref lines git gave the squad's.
    expect(fs.readFileSync(log, 'utf8')).toMatch(
      /^pre-commit\npre-push\nrefs\/heads\/pip\/ws9-4-dock-tabs [0-9a-f]+ refs\/heads\/pip\/ws9-4-dock-tabs 0+\n$/
    )
  })

  it('keeps chaining to the original hooks when installed again', async () => {
    const before = git(wt, 'rev-parse', '--git-path', 'hooks')
    await installSquadHooks(wt, 'pip')
    expect(git(wt, 'rev-parse', '--git-path', 'hooks')).toBe(before)
    expect(squadWorktreeOf(wt)?.chain).toBe(path.join(repo, '.git', 'hooks'))
  })

  it('Take over hands the worktree back: the original hooks run, and main can be pushed (U14)', async () => {
    const before = path.join(repo, '.git', 'hooks')
    await releaseSquadHooks(wt)
    expect(squadWorktreeOf(wt)).toBeNull()
    expect(path.resolve(git(wt, 'rev-parse', '--git-path', 'hooks'))).toBe(before)
    expect(push(wt, 'origin', 'HEAD:main')).toMatchObject({ ok: true })
    // Again is a no-op.
    await releaseSquadHooks(wt)
    expect(squadWorktreeOf(wt)).toBeNull()
  })

  it('finds the squad worktree from any folder in it, and nothing in the main checkout', () => {
    fs.mkdirSync(path.join(wt, 'src', 'deep'), { recursive: true })
    expect(squadWorktreeOf(path.join(wt, 'src', 'deep'))).toMatchObject({
      familiar: 'pip',
      root: wt,
      gitDir: path.join(repo, '.git', 'worktrees', 'pip-ws9-4-dock-tabs'),
      commonDir: path.join(repo, '.git')
    })
    expect(squadWorktreeOf(repo)).toBeNull()
    expect(squadWorktreeOf(tmp)).toBeNull()
  })

  it('takes the Familiar from the branch, and refuses a branch without one', () => {
    expect(familiarOfBranch('orin/notes')).toBe('orin')
    expect(() => familiarOfBranch('main')).toThrow(/squad branch/)
    expect(() => familiarOfBranch('Bad Name/x')).toThrow(/squad branch/)
  })
})
