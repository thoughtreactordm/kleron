import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'fs'
import { mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { CORE_TOOLS, type CoreTool, type ToolExecContext } from '../tools/coreTools'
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
