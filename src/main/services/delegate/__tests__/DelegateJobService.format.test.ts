import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DelegateJobService,
  type DelegateFormatOptions,
  type DelegateRunner
} from '../DelegateJobService'
import type { DelegateRunResult } from '../runners'

type Run = { opts: Parameters<DelegateRunner>[0]; end: (r: DelegateRunResult) => void }

let root: string
let file: string
let runs: Run[]
let hasUncommittedChanges: ReturnType<typeof vi.fn<DelegateFormatOptions['hasUncommittedChanges']>>
let svc: DelegateJobService
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kleron-format-'))
  file = join(root, 'a.ts')
  runs = []
  hasUncommittedChanges = vi.fn(async () => false)
  svc = new DelegateJobService(
    (opts) => new Promise((end) => runs.push({ opts, end })),
    undefined,
    undefined,
    undefined,
    undefined,
    { format: async ({ after }) => after.toUpperCase(), hasUncommittedChanges }
  )
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const read = (): string => readFileSync(file, 'utf8')
const start = (): string =>
  svc.start({
    conversationId: 'c1',
    emit: () => {},
    model: 'ollama:m',
    prompt: 'edit',
    writable: true,
    cwd: root
  })
let calls = 0
function write(run: Run, text: string, isError = false): void {
  const callId = `c${++calls}`
  const step = { timestamp: 0, callId, toolName: 'write_file', toolInput: { path: 'a.ts' } }
  run.opts.onStep?.({ ...step, kind: 'tool-use' })
  if (!isError) writeFileSync(file, text)
  run.opts.onStep?.({ timestamp: 0, callId, kind: 'tool-result', text: '', isError })
}
async function end(n: number, jobId: string): Promise<void> {
  runs[n].end({ success: true, text: 'ok', model: 'm', durationMs: 1, writtenFiles: ['a.ts'] })
  await svc.await('c1', jobId)
}

describe('formatting what a job wrote', () => {
  it('formats the last text the job left, before its result goes back', async () => {
    const id = start()
    write(runs[0], 'one')
    write(runs[0], 'two')
    write(runs[0], 'refused', true)
    await end(0, id)
    expect(read()).toBe('TWO')
  })

  it('leaves a file alone that held uncommitted changes, unless a job made them', async () => {
    const first = start()
    write(runs[0], 'one')
    await end(0, first)
    hasUncommittedChanges.mockResolvedValue(true)
    const second = start()
    write(runs[1], 'two')
    await end(1, second)
    expect(read()).toBe('TWO')

    writeFileSync(file, 'the user')
    const third = start()
    write(runs[2], 'three')
    await end(2, third)
    expect(read()).toBe('three')
    // What the third job left still holds the user's text.
    const fourth = start()
    write(runs[3], 'four')
    await end(3, fourth)
    expect(read()).toBe('four')
  })

  it('leaves a file alone that someone changed after the job', async () => {
    const id = start()
    write(runs[0], 'one')
    writeFileSync(file, 'the user')
    await end(0, id)
    expect(read()).toBe('the user')
  })

  it('leaves a file alone while another job is writing it', async () => {
    const a = start()
    const b = start()
    write(runs[0], 'one')
    write(runs[1], 'two')
    write(runs[0], 'three')
    await end(0, a)
    expect(read()).toBe('three')
    write(runs[1], 'four')
    await end(1, b)
    expect(read()).toBe('FOUR')
  })

  it('does not format after a cancel', async () => {
    const id = start()
    write(runs[0], 'one')
    svc.cancel('c1', id)
    await end(0, id)
    expect(read()).toBe('one')
  })
})
