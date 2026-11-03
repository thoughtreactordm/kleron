// @vitest-environment node
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { pathToFileURL } from 'url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  findOutsideRootWrite,
  findReadOnlyWrite,
  planWriteRevert,
  revertEscapedWrite
} from '../writeGuard'

const root = path.resolve('/proj')

describe('findReadOnlyWrite', () => {
  it('flags every file-writing tool, including one inside the project', () => {
    const inside = path.join(root, 'src', 'a.ts')
    expect(findReadOnlyWrite('write_to_file', { TargetFile: inside })).toBe(inside)
    expect(findReadOnlyWrite('edit_file', { FilePath: inside })).toBe(inside)
    expect(findReadOnlyWrite('view_file', { AbsolutePath: inside })).toBeNull()
    expect(findReadOnlyWrite('run_command', { Cwd: inside })).toBeNull()
  })
})

describe('findOutsideRootWrite', () => {
  it('flags a write tool whose path leaves the root', () => {
    const target = path.resolve('/elsewhere/x.txt')
    expect(findOutsideRootWrite(root, 'write_to_file', { TargetFile: target })).toBe(target)
    expect(findOutsideRootWrite(root, 'replace_file_content', { TargetFile: target })).toBe(target)
  })

  it('flags a relative path that climbs out of the root', () => {
    expect(findOutsideRootWrite(root, 'write_to_file', { TargetFile: '../sibling/x.txt' })).toBe(
      '../sibling/x.txt'
    )
  })

  it('reads file:// URIs', () => {
    const uri = pathToFileURL(path.resolve('/elsewhere/x.txt')).href
    expect(findOutsideRootWrite(root, 'write_to_file', { TargetFile: uri })).toBe(uri)
  })

  it('allows writes inside the root', () => {
    expect(
      findOutsideRootWrite(root, 'write_to_file', { TargetFile: path.join(root, 'a', 'b.ts') })
    ).toBeNull()
  })

  it('ignores tools that do not write, and non-path arguments', () => {
    const outside = path.resolve('/elsewhere/x.txt')
    expect(findOutsideRootWrite(root, 'view_file', { AbsolutePath: outside })).toBeNull()
    expect(findOutsideRootWrite(root, 'run_command', { Cwd: outside })).toBeNull()
    expect(
      findOutsideRootWrite(root, 'write_to_file', {
        CodeContent: outside,
        TargetFile: path.join(root, 'ok.ts')
      })
    ).toBeNull()
    expect(findOutsideRootWrite(root, 'write_to_file', undefined)).toBeNull()
  })
})

describe('planWriteRevert', () => {
  const p = pathToFileURL(path.resolve('/elsewhere/x.txt')).href
  const local = path.resolve('/elsewhere/x.txt')

  it('deletes a file the delegate created', () => {
    expect(planWriteRevert({ path: p, beforeContent: null, afterContent: 'new' }, 'new')).toEqual({
      action: 'delete',
      path: local
    })
  })

  it('restores the original content of a file the delegate edited', () => {
    expect(
      planWriteRevert({ path: p, beforeContent: 'old', afterContent: 'new' }, 'new\r\n')
    ).toEqual({
      action: 'restore',
      path: local,
      content: 'old\r\n'
    })
  })

  it('keeps the on-disk line endings and final newline when restoring', () => {
    const snapshot = { path: p, beforeContent: 'a\nb', afterContent: 'a\nc' }
    expect(planWriteRevert(snapshot, 'a\r\nc\r\n')).toMatchObject({ content: 'a\r\nb\r\n' })
    expect(planWriteRevert(snapshot, 'a\nc\n')).toMatchObject({ content: 'a\nb\n' })
    expect(planWriteRevert(snapshot, 'a\nc')).toMatchObject({ content: 'a\nb' })
  })

  it('leaves a file alone if it no longer matches the delegate write', () => {
    const plan = planWriteRevert(
      { path: p, beforeContent: 'old', afterContent: 'new' },
      'someone else'
    )
    expect(plan.action).toBe('skip')
  })

  it('skips a file that is not on disk', () => {
    expect(
      planWriteRevert({ path: p, beforeContent: null, afterContent: 'new' }, null).action
    ).toBe('skip')
  })
})

describe('revertEscapedWrite', () => {
  let dir: string
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const codeActionStep = (
    target: string,
    lines: Array<{ text: string; type: string }>,
    createFile = false
  ): Record<string, unknown> => ({
    type: 'CORTEX_STEP_TYPE_CODE_ACTION',
    status: 'CORTEX_STEP_STATUS_DONE',
    metadata: { toolCall: { id: 'call-1', name: 'write_to_file' } },
    codeAction: {
      actionResult: {
        edit: {
          absoluteUri: pathToFileURL(target).href,
          createFile,
          diff: { unifiedDiff: { lines } }
        }
      }
    }
  })

  const clientWith = (
    steps: unknown[]
  ): { getCascadeTrajectorySteps: ReturnType<typeof vi.fn> } => ({
    getCascadeTrajectorySteps: vi.fn().mockResolvedValue({ steps })
  })

  it('removes a file the delegate created', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wg-'))
    const target = path.join(dir, 'escaped.txt')
    fs.writeFileSync(target, 'probe\n')
    const step = codeActionStep(
      target,
      [{ text: 'probe', type: 'UNIFIED_DIFF_LINE_TYPE_INSERT' }],
      true
    )

    const outcome = await revertEscapedWrite(clientWith([step]) as never, 'c1', 'call-1')

    expect(outcome).toMatch(/^Reverted: removed/)
    expect(fs.existsSync(target)).toBe(false)
  })

  it('restores the original content of an edited file', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wg-'))
    const target = path.join(dir, 'edited.txt')
    fs.writeFileSync(target, 'changed')
    const step = codeActionStep(target, [
      { text: 'original', type: 'UNIFIED_DIFF_LINE_TYPE_DELETE' },
      { text: 'changed', type: 'UNIFIED_DIFF_LINE_TYPE_INSERT' }
    ])

    const outcome = await revertEscapedWrite(clientWith([step]) as never, 'c1', 'call-1')

    expect(outcome).toMatch(/^Reverted: restored/)
    expect(fs.readFileSync(target, 'utf-8')).toBe('original')
  })

  it('gives up cleanly when the write step never appears', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-wg-'))
    const outcome = await revertEscapedWrite(clientWith([]) as never, 'c1', 'call-1', {
      attempts: 2,
      intervalMs: 1
    })
    expect(outcome).toMatch(/^Not reverted/)
  })
})
