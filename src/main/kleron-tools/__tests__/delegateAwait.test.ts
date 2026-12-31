import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegateRunResult } from '../../services/delegate/runners'
import type { SubagentStep } from '../../../shared/streamEvents'

// kleron_delegate_await against a real DelegateJobService (the runner is a manually settled fake):
// every reply names the job it is about.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))

const h = vi.hoisted(() => ({
  resolvers: [] as Array<(r: DelegateRunResult) => void>,
  onStep: undefined as ((step: SubagentStep) => void) | undefined
}))

vi.mock('../../services/delegate', async () => {
  const { DelegateJobService } = await import('../../services/delegate/DelegateJobService')
  return {
    delegateJobService: new DelegateJobService(
      ({ onStep }) =>
        new Promise<DelegateRunResult>((resolve) => {
          h.onStep = onStep
          h.resolvers.push(resolve)
        })
    )
  }
})

import { delegateJobService } from '../../services/delegate'
import { delegateAwait, delegateAwaitTimeoutSeconds } from '../delegate'
import type { KleronToolContext } from '../core'

const ctx = (conversationId: string, brand = 'claude'): KleronToolContext =>
  ({ conversationId, brand, emit: () => {} }) as unknown as KleronToolContext

const start = (conversationId: string): string =>
  delegateJobService.start({ conversationId, emit: () => {}, model: 'ollama:m', prompt: 'p' })

async function awaitJob(
  conversationId: string,
  jobId: string,
  timeoutSeconds?: number
): Promise<Record<string, unknown>> {
  const result = await delegateAwait.handler({ jobId, timeoutSeconds }, ctx(conversationId))
  return JSON.parse(result.content) as Record<string, unknown>
}

let seq = 0
const conv = (): string => `await-conv-${++seq}`

beforeEach(() => {
  h.resolvers.length = 0
})

describe('kleron_delegate_await', () => {
  it('names the job on a successful result', async () => {
    const c = conv()
    const jobId = start(c)
    await vi.waitFor(() => expect(h.resolvers).toHaveLength(1))
    h.resolvers[0]({ success: true, text: 'answer', model: 'm', durationMs: 1 })

    expect(await awaitJob(c, jobId)).toMatchObject({ jobId, success: true, result: 'answer' })
  })

  it('returns the diff of a job that wrote files, and asks for it to be read', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'kleron-await-'))
    writeFileSync(join(cwd, 'a.ts'), 'one\n')
    const c = conv()
    const jobId = delegateJobService.start({
      conversationId: c,
      emit: () => {},
      model: 'ollama:m',
      prompt: 'p',
      writable: true,
      cwd
    })
    await vi.waitFor(() => expect(h.resolvers).toHaveLength(1))
    const step = { timestamp: 0, callId: 'c1' }
    h.onStep?.({
      ...step,
      kind: 'tool-use',
      toolName: 'edit_file',
      toolInput: { path: 'a.ts' }
    })
    writeFileSync(join(cwd, 'a.ts'), 'two\n')
    h.onStep?.({ ...step, kind: 'tool-result', text: '' })
    h.resolvers[0]({ success: true, text: 'done', model: 'm', durationMs: 1 })

    const reply = await awaitJob(c, jobId)
    expect(reply.diff).toBe('--- a.ts\n+++ a.ts\n@@ -1,1 +1,1 @@\n-one\n+two')
    expect(reply.diffNote).toContain('Passing checks')
    rmSync(cwd, { recursive: true, force: true })
  })

  it('names the job on a failed result', async () => {
    const c = conv()
    const jobId = start(c)
    await vi.waitFor(() => expect(h.resolvers).toHaveLength(1))
    h.resolvers[0]({ success: false, text: '', model: 'm', durationMs: 1, error: 'boom' })

    expect(await awaitJob(c, jobId)).toMatchObject({ jobId, success: false, error: 'boom' })
  })

  it('reports a job as still running when the wait ends first', async () => {
    const c = conv()
    const jobId = start(c)
    await vi.waitFor(() => expect(h.resolvers).toHaveLength(1))

    const reply = await awaitJob(c, jobId, 0.01)

    expect(reply).toMatchObject({ jobId, status: 'running', model: 'ollama:m' })
    expect(typeof reply.elapsedMs).toBe('number')
    expect(reply).not.toHaveProperty('success')
    expect(reply).not.toHaveProperty('error')
    expect(reply).not.toHaveProperty('result')

    h.resolvers[0]({ success: true, text: 'answer', model: 'm', durationMs: 1 })
    expect(await awaitJob(c, jobId)).toMatchObject({ jobId, success: true, result: 'answer' })
  })

  it('caps the wait at 240s for a Muse caller, other brands uncapped', async () => {
    expect(delegateAwaitTimeoutSeconds('muse', 9999)).toBe(240)
    expect(delegateAwaitTimeoutSeconds('muse', undefined)).toBe(120)
    expect(delegateAwaitTimeoutSeconds('muse', 60)).toBe(60)
    expect(delegateAwaitTimeoutSeconds('claude', 9999)).toBe(9999)
    expect(delegateAwaitTimeoutSeconds('claude', undefined)).toBeUndefined()
  })

  it('ends a Muse wait at 240s with the still-running reply', async () => {
    vi.useFakeTimers()
    try {
      const c = conv()
      const jobId = start(c)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.resolvers).toHaveLength(1)

      let settled = false
      const waiting = delegateAwait
        .handler({ jobId, timeoutSeconds: 9999 }, ctx(c, 'muse'))
        .then((r) => {
          settled = true
          return r
        })
      await vi.advanceTimersByTimeAsync(239_000)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1_000)
      const reply = JSON.parse((await waiting).content) as Record<string, unknown>
      expect(reply).toMatchObject({ jobId, status: 'running' })
      expect(reply).not.toHaveProperty('success')

      h.resolvers[0]({ success: true, text: 'answer', model: 'm', durationMs: 1 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not end another brand’s wait at 240s', async () => {
    vi.useFakeTimers()
    try {
      const c = conv()
      const jobId = start(c)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.resolvers).toHaveLength(1)

      let settled = false
      const waiting = delegateAwait
        .handler({ jobId, timeoutSeconds: 9999 }, ctx(c, 'claude'))
        .then((r) => {
          settled = true
          return r
        })
      await vi.advanceTimersByTimeAsync(240_000)
      expect(settled).toBe(false)

      h.resolvers[0]({ success: true, text: 'answer', model: 'm', durationMs: 1 })
      const reply = JSON.parse((await waiting).content) as Record<string, unknown>
      expect(reply).toMatchObject({ jobId, success: true, result: 'answer' })
    } finally {
      vi.useRealTimers()
    }
  })

  it("names the job it could not find, including another conversation's", async () => {
    const jobId = start(conv())

    expect(await awaitJob(conv(), 'dlg-missing')).toMatchObject({
      jobId: 'dlg-missing',
      success: false
    })
    expect(await awaitJob(conv(), jobId)).toMatchObject({ jobId, success: false })
  })
})
