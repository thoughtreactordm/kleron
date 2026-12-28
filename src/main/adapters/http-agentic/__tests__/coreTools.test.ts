import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs, writeFileSync } from 'fs'
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  CORE_TOOLS,
  attachWriteFileBeforeSnapshot,
  type CoreTool,
  type ToolExecContext
} from '../tools/coreTools'
import { dispatchToolCall, getTool } from '../tools/dispatcher'

const tool = (name: string): CoreTool => CORE_TOOLS.find((t) => t.name === name)!
const ctx = (cwd: string): ToolExecContext => ({ cwd, signal: new AbortController().signal })

describe('core tools', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kra-core-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('write_file creates parent dirs, read_file reads it back', async () => {
    await tool('write_file').execute({ path: 'a/b/c.txt', content: 'hello' }, ctx(dir))
    const out = await tool('read_file').execute({ path: 'a/b/c.txt' }, ctx(dir))
    expect(out).toBe('hello')
  })

  it('attachWriteFileBeforeSnapshot captures prior body or null for new files', async () => {
    const missing = await attachWriteFileBeforeSnapshot(
      { path: 'nope.txt', content: 'x' },
      { cwd: dir }
    )
    expect(missing.before_content).toBeNull()

    await fs.writeFile(join(dir, 'exists.txt'), 'prior')
    const existing = await attachWriteFileBeforeSnapshot(
      { path: 'exists.txt', content: 'next' },
      { cwd: dir }
    )
    expect(existing.before_content).toBe('prior')
    expect(existing.content).toBe('next')
  })

  it('reaches sibling folders by absolute path, and nothing beyond them', async () => {
    const site = join(dir, 'site')
    const app = join(dir, 'app')
    const other = join(dir, 'other')
    for (const d of [site, app, other]) await fs.mkdir(d)
    await fs.writeFile(join(app, 'a.txt'), 'needle')
    await fs.writeFile(join(other, 'o.txt'), 'needle')
    await fs.symlink(other, join(app, 'link'), 'junction')
    const multi = { ...ctx(site), extraRoots: [app] }
    const path = join(app, 'a.txt')

    expect(await tool('read_file').execute({ path }, multi)).toBe('needle')
    expect(await tool('list_dir').execute({ path: app }, multi)).toContain('a.txt')
    // The path grep reports must work as the next call's `path`.
    const hit = await tool('grep').execute({ pattern: 'needle', path: app }, multi)
    expect(hit).toBe(`${path.replace(/\\/g, '/')}:1: needle`)
    await tool('edit_file').execute({ path, old_string: 'needle', new_string: 'pin' }, multi)
    expect(await attachWriteFileBeforeSnapshot({ path }, multi)).toMatchObject({
      before_content: 'pin'
    })

    const escapes = /path escapes the project/
    await expect(tool('read_file').execute({ path: join(other, 'o.txt') }, multi)).rejects.toThrow(
      escapes
    )
    await expect(
      tool('write_file').execute({ path: join(app, 'link', 'x.txt'), content: 'x' }, multi)
    ).rejects.toThrow(escapes)
    await expect(tool('read_file').execute({ path }, ctx(site))).rejects.toThrow(escapes)
  })

  it('edit_file requires a unique match unless replace_all', async () => {
    await tool('write_file').execute({ path: 'f.txt', content: 'x x x' }, ctx(dir))
    await expect(
      tool('edit_file').execute({ path: 'f.txt', old_string: 'x', new_string: 'y' }, ctx(dir))
    ).rejects.toThrow(/not unique/)
    await tool('edit_file').execute(
      { path: 'f.txt', old_string: 'x', new_string: 'y', replace_all: true },
      ctx(dir)
    )
    expect(await fs.readFile(join(dir, 'f.txt'), 'utf8')).toBe('y y y')
  })

  it('edit_file writes $ sequences in the new text as typed', async () => {
    await tool('write_file').execute({ path: 'f.sh', content: 'a OLD b' }, ctx(dir))
    const typed = "echo $$ $& $` grep '^x$' f"
    await tool('edit_file').execute(
      { path: 'f.sh', old_string: 'OLD', new_string: typed },
      ctx(dir)
    )
    expect(await fs.readFile(join(dir, 'f.sh'), 'utf8')).toBe(`a ${typed} b`)
  })

  it('list_dir marks directories with a trailing slash', async () => {
    await fs.mkdir(join(dir, 'sub'))
    await fs.writeFile(join(dir, 'top.txt'), '')
    const out = await tool('list_dir').execute({}, ctx(dir))
    expect(out.split('\n').sort()).toEqual(['sub/', 'top.txt'])
  })

  it('confines paths to the project cwd', async () => {
    await expect(tool('read_file').execute({ path: '../../etc/passwd' }, ctx(dir))).rejects.toThrow(
      /escapes the project directory/
    )
  })

  it('bash runs a command and reports its exit code', async () => {
    const out = await tool('bash').execute({ command: 'echo hi' }, ctx(dir))
    expect(out).toContain('hi')
    expect(out).toContain('exit code 0')
  })

  it('bash keeps a character whose bytes arrive in two chunks', async () => {
    await fs.writeFile(
      join(dir, 'split.js'),
      `const bytes = Buffer.from('✓')
      process.stdout.write(bytes.subarray(0, 1))
      setTimeout(() => process.stdout.write(bytes.subarray(1)), 200)`
    )
    const out = await tool('bash').execute({ command: 'node split.js' }, ctx(dir))
    expect(out).toBe('✓\n[exit code 0]')
  })

  it('bash keeps the exit code when the output is truncated', async () => {
    await fs.writeFile(
      join(dir, 'fail.js'),
      "process.stdout.write('x'.repeat(200_000), () => process.exit(1))"
    )
    const out = await tool('bash').execute({ command: 'node fail.js' }, ctx(dir))
    expect(out).toMatch(/x\n…\(truncated; 200000 chars total\)\n\[exit code 1\]$/)
  })

  describe.skipIf(process.platform === 'win32')('bash with a child holding the pipes', () => {
    const childPid = async (): Promise<number> =>
      vi.waitFor(async () => {
        const pid = Number(await fs.readFile(join(dir, 'pid'), 'utf8'))
        expect(pid).toBeGreaterThan(0)
        return pid
      })
    const expectGone = (pid: number): Promise<void> =>
      vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 5_000)
    const command = 'sleep 10 & echo $! > pid; wait'

    it('ends the call and the child on timeout', async () => {
      const startedAt = Date.now()
      const out = await tool('bash').execute({ command, timeout_ms: 300 }, ctx(dir))
      expect(out).toContain('signal SIGTERM')
      expect(Date.now() - startedAt).toBeLessThan(5_000)
      await expectGone(await childPid())
    })

    it('ends the child on abort', async () => {
      const abort = new AbortController()
      const run = tool('bash').execute({ command }, { cwd: dir, signal: abort.signal })
      const pid = await childPid()
      abort.abort()
      expect(await run).toContain('[command aborted]')
      await expectGone(pid)
    })

    it('returns when the command exits and leaves a process in the background', async () => {
      const startedAt = Date.now()
      const out = await tool('bash').execute({ command: 'sleep 10 & echo up' }, ctx(dir))
      expect(out).toBe('up\n[exit code 0]')
      expect(Date.now() - startedAt).toBeLessThan(5_000)
    })
  })

  it('grep finds matching lines with path:line prefixes', async () => {
    await fs.mkdir(join(dir, 'src'))
    await fs.writeFile(join(dir, 'src/a.ts'), 'const foo = 1\nconst bar = 2\n')
    await fs.writeFile(join(dir, 'src/b.ts'), 'no match here\n')
    const out = await tool('grep').execute({ pattern: 'foo' }, ctx(dir))
    expect(out).toContain('src/a.ts:1: const foo = 1')
    expect(out).not.toContain('b.ts')
  })

  it('grep is read-only (does not mutate) and reports no matches cleanly', async () => {
    expect(tool('grep').mutating).toBe(false)
    await fs.writeFile(join(dir, 'a.txt'), 'hello')
    expect(await tool('grep').execute({ pattern: 'zzz' }, ctx(dir))).toBe('(no matches)')
  })

  it('grep honors a filename glob filter', async () => {
    await fs.writeFile(join(dir, 'a.ts'), 'needle')
    await fs.writeFile(join(dir, 'a.md'), 'needle')
    const out = await tool('grep').execute({ pattern: 'needle', glob: '*.ts' }, ctx(dir))
    expect(out).toContain('a.ts')
    expect(out).not.toContain('a.md')
  })

  it('grep skips node_modules and confines paths to the cwd', async () => {
    await fs.mkdir(join(dir, 'node_modules'))
    await fs.writeFile(join(dir, 'node_modules/dep.js'), 'secret')
    await fs.writeFile(join(dir, 'own.js'), 'secret')
    const out = await tool('grep').execute({ pattern: 'secret' }, ctx(dir))
    expect(out).toContain('own.js')
    expect(out).not.toContain('node_modules')
    await expect(tool('grep').execute({ pattern: 'x', path: '../..' }, ctx(dir))).rejects.toThrow(
      /escapes the project directory/
    )
  })

  it('grep says when it stopped at the match limit between files', async () => {
    const lines = Array.from({ length: 100 }, () => 'needle').join('\n')
    await fs.writeFile(join(dir, 'a.txt'), lines)
    await fs.writeFile(join(dir, 'b.txt'), lines)
    const out = await tool('grep').execute({ pattern: 'needle' }, ctx(dir))
    expect(out).toMatch(/^\(showing first 100 matches\)\n/)
  })

  it('grep does not claim a cut when it found exactly the limit', async () => {
    await fs.writeFile(join(dir, 'a.txt'), Array.from({ length: 100 }, () => 'needle').join('\n'))
    await fs.writeFile(join(dir, 'b.txt'), 'nothing here')
    const out = await tool('grep').execute({ pattern: 'needle' }, ctx(dir))
    expect(out.split('\n')).toHaveLength(100)
  })

  it('grep says when it stopped at the file limit', async () => {
    for (let i = 0; i <= 5_000; i++) writeFileSync(join(dir, `${i}.txt`), 'x')
    const out = await tool('grep').execute({ pattern: 'needle' }, ctx(dir))
    expect(out).toContain('only the first 5000 files were searched')
  }, 30_000)

  it('grep rejects an invalid regex', async () => {
    await expect(tool('grep').execute({ pattern: '[unclosed' }, ctx(dir))).rejects.toThrow(
      /invalid regex/
    )
  })
})

describe('dispatcher', () => {
  it('turns a thrown tool error into an error result, not a throw', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kra-disp-'))
    const res = await dispatchToolCall('read_file', { path: 'nope.txt' }, ctx(dir))
    expect(res.isError).toBe(true)
    await rm(dir, { recursive: true, force: true })
  })

  it('reports unknown tools as an error result', async () => {
    const res = await dispatchToolCall('not_a_tool', {}, ctx('/tmp'))
    expect(res).toEqual({ content: "Unknown tool 'not_a_tool'.", isError: true })
  })

  it('exposes metadata for gating (mutating + surface)', () => {
    expect(getTool('read_file')?.mutating).toBe(false)
    expect(getTool('write_file')?.surface).toBe('file-edit')
    expect(getTool('bash')?.surface).toBe('shell-cmd')
  })
})
