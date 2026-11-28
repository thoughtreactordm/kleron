import { tmpdir } from 'os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegateRunResult } from '../../services/delegate/runners'

// kleron_delegate_await against a real DelegateJobService (the runner is a
// manually settled fake): every reply names the job it is about (WS2-30).

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))

const h = vi.hoisted(() => ({
  resolvers: [] as Array<(r: DelegateRunResult) => void>
}))

vi.mock('../../services/delegate', async () => {
  const { DelegateJobService } = await import('../../services/delegate/DelegateJobService')
  return {
    delegateJobService: new DelegateJobService(
      () =>
        new Promise<DelegateRunResult>((resolve) => {
          h.resolvers.push(resolve)
        })
    )
  }
})

import { delegateJobService } from '../../services/delegate'
import { delegateAwait } from '../delegate'
import type { KleronToolContext } from '../core'

const ctx = (conversationId: string): KleronToolContext =>
  ({ conversationId, emit: () => {} }) as unknown as KleronToolContext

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

  it("names the job it could not find, including another conversation's", async () => {
    const jobId = start(conv())

    expect(await awaitJob(conv(), 'dlg-missing')).toMatchObject({
      jobId: 'dlg-missing',
      success: false
    })
    expect(await awaitJob(conv(), jobId)).toMatchObject({ jobId, success: false })
  })
})
