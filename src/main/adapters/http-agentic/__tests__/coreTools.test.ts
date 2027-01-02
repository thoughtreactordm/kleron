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

  describe('edit and write replies', () => {
    const body = Array.from({ length: 20 }, (_, i) => `const value${i} = compute(${i})`)
    const file = (): Promise<string> => fs.readFile(join(dir, 'f.ts'), 'utf8')
    const edit = (input: Record<string, unknown>): Promise<string> =>
      tool('edit_file').execute({ path: 'f.ts', ...input }, ctx(dir))
    const write = (input: Record<string, unknown>): Promise<string> =>
      tool('write_file').execute({ path: 'f.ts', ...input }, ctx(dir))
    beforeEach(() => fs.writeFile(join(dir, 'f.ts'), body.join('\n')))

    it('shows the changed lines with a few around them', async () => {
      const reply = await edit({ old_string: body[9], new_string: 'const a = 1\nconst b = 2' })
      expect(reply.split('\n').slice(1)).toEqual([
        `7| ${body[6]}`,
        `8| ${body[7]}`,
        `9| ${body[8]}`,
        '10| const a = 1',
        '11| const b = 2',
        `12| ${body[10]}`,
        `13| ${body[11]}`,
        `14| ${body[12]}`
      ])
    })

    it('shows every place a replace_all changed, up to a limit', async () => {
      const reply = await edit({ old_string: 'const', new_string: 'let', replace_all: true })
      expect(reply).toContain('20 replacements')
      expect(reply).toContain('20| let value19 = compute(19)')

      await fs.writeFile(join(dir, 'f.ts'), Array(500).fill('const x').join('\n'))
      const long = await edit({ old_string: 'const', new_string: 'let', replace_all: true })
      expect(long.split('\n').length).toBeLessThan(45)
      expect(long).toContain('more changed lines not shown')
    })

    it('says so and changes nothing when nothing matches', async () => {
      await expect(edit({ old_string: 'compute(12);', new_string: 'x' })).rejects.toThrow(
        /not found in f\.ts\. Nothing was changed\. Copy the text exactly/
      )
      expect(await file()).toBe(body.join('\n'))
    })

    it('gives the line numbers of several matches and does not suggest replace_all', async () => {
      const error = await edit({ old_string: 'compute(1', new_string: 'x' }).catch((e: Error) => e)
      expect(String(error)).toContain('11 places in f.ts, at lines 2, 11, 12')
      expect(String(error)).not.toContain('replace_all')
    })

    it('says so when an edit changes nothing or leaves a part out', async () => {
      const same = { old_string: body[0], new_string: body[0] }
      await expect(edit(same)).rejects.toThrow(/Nothing was changed/)
      await expect(edit({ old_string: body[0] })).rejects.toThrow(/'new_string' is required/)
      await expect(edit({ old_string: '', new_string: 'x' })).rejects.toThrow(/existing line/)
      expect(await file()).toBe(body.join('\n'))
      expect(await edit({ old_string: body[0], new_string: '' })).toContain('1 replacement')
    })

    it('matches LF text in a CRLF file and keeps its line endings', async () => {
      await fs.writeFile(join(dir, 'f.ts'), 'a\r\nb\r\nc\r\n')
      await edit({ old_string: 'a\nb', new_string: 'a\nx\nb' })
      expect(await file()).toBe('a\r\nx\r\nb\r\nc\r\n')
    })

    it('refuses a write without content, and one that would drop most of a file', async () => {
      await expect(write({})).rejects.toThrow(/'content' is required/)
      const partial = { content: body.slice(0, 3).join('\n') }
      const refusal = await write(partial).catch((e: Error) => e)
      expect(String(refusal)).toMatch(/would remove 17 of its 20 lines.*edit_file/)
      expect(String(refusal)).not.toContain('replace_file')
      expect(await file()).toBe(body.join('\n'))

      await write({ ...partial, replace_file: true })
      expect(await file()).toBe(partial.content)
    })

    it('still writes new, empty, short and mostly unchanged files', async () => {
      await write({ content: [...body.slice(0, 15), 'more'].join('\n') })
      await write({ content: '', replace_file: true })
      expect(await file()).toBe('')
      await write({ content: 'short' })
      await write({ content: 'other' })
      expect(await write({ content: 'other' })).toContain('nothing changed')
      await write({ path: 'empty.ts', content: '' })
      expect(await fs.readFile(join(dir, 'empty.ts'), 'utf8')).toBe('')
    })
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

  it('refuses a write without content for callers that never run the check first', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kra-disp-'))
    await fs.writeFile(join(dir, 'a.ts'), 'kept')
    const res = await dispatchToolCall('write_file', { path: 'a.ts' }, ctx(dir))
    expect(res.isError).toBe(true)
    expect(await fs.readFile(join(dir, 'a.ts'), 'utf8')).toBe('kept')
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
