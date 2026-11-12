import { tmpdir } from 'os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegateRunResult } from '../../services/delegate/runners'

// kleron_delegate_cancel against a real DelegateJobService (the runner is a
// manually settled fake), scoped to the calling conversation.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))

const h = vi.hoisted(() => ({
  resolvers: [] as Array<(r: DelegateRunResult) => void>,
  signals: [] as AbortSignal[]
}))

vi.mock('../../services/delegate', async () => {
  const { DelegateJobService } = await import('../../services/delegate/DelegateJobService')
  return {
    delegateJobService: new DelegateJobService(
      (o) =>
        new Promise<DelegateRunResult>((resolve) => {
          if (o.signal) h.signals.push(o.signal)
          h.resolvers.push(resolve)
        })
    )
  }
})

import { delegateJobService } from '../../services/delegate'
import { delegateCancel } from '../delegate'
import type { KleronToolContext } from '../core'

const ctx = (conversationId: string): KleronToolContext =>
  ({ conversationId, emit: () => {} }) as unknown as KleronToolContext

const start = (conversationId: string, prompt: string): string =>
  delegateJobService.start({ conversationId, emit: () => {}, model: 'ollama:m', prompt })

const cancelled: DelegateRunResult = {
  success: false,
  text: '',
  model: 'ollama:m',
  durationMs: 1,
  error: 'Delegate was cancelled.'
}

async function call(
  conversationId: string,
  args: { jobId?: string }
): Promise<{ text: string; isError: boolean }> {
  const result = await delegateCancel.handler(args, ctx(conversationId))
  return { text: result.content, isError: result.isError }
}

let seq = 0
const conv = (): string => `conv-${++seq}`

beforeEach(() => {
  h.resolvers.length = 0
  h.signals.length = 0
})

describe('kleron_delegate_cancel', () => {
  it('with no jobId cancels every running and queued job of this conversation', async () => {
    const c = conv()
    const ids = Array.from({ length: 5 }, (_, i) => start(c, `job-${i}`))
    const res = await call(c, {})
    expect(res.isError).toBe(false)
    expect(JSON.parse(res.text)).toEqual({ cancelled: ids, alreadyFinished: [] })
    expect(h.signals.every((s) => s.aborted)).toBe(true)
    // The queued fifth job settles at once; it never ran.
    expect(await delegateJobService.await(c, ids[4])).toMatchObject({ success: false })
    expect(h.resolvers).toHaveLength(4)
  })

  it('cancels a single job and reports one that already finished', async () => {
    const c = conv()
    const done = start(c, 'quick')
    const live = start(c, 'slow')
    const other = start(c, 'other')
    h.resolvers[0]({ success: true, text: 'ok', model: 'ollama:m', durationMs: 1 })
    await delegateJobService.await(c, done)

    expect(JSON.parse((await call(c, { jobId: live })).text)).toEqual({
      cancelled: [live],
      alreadyFinished: []
    })
    expect(h.signals[1].aborted).toBe(true)
    expect(h.signals[2].aborted).toBe(false) // only the named job
    h.resolvers[1](cancelled)
    expect(await delegateJobService.await(c, live)).toMatchObject({ success: false })

    expect(JSON.parse((await call(c, { jobId: done })).text)).toEqual({
      cancelled: [],
      alreadyFinished: [done]
    })
    expect(delegateJobService.status(c, done)).toMatchObject({ status: 'done' })
    expect(delegateJobService.status(c, other)).toMatchObject({ status: 'running' })
  })

  it('refuses an unknown jobId', async () => {
    const res = await call(conv(), { jobId: 'dlg-nope' })
    expect(res.isError).toBe(true)
    expect(res.text).toMatch(/No delegate job "dlg-nope"/)
  })

  it("refuses another conversation's job and leaves it running", async () => {
    const owner = conv()
    const intruder = conv()
    const jobId = start(owner, 'mine')

    const single = await call(intruder, { jobId })
    expect(single.isError).toBe(true)
    expect(JSON.parse((await call(intruder, {})).text)).toEqual({
      cancelled: [],
      alreadyFinished: []
    })
    expect(h.signals[0].aborted).toBe(false)
    expect(delegateJobService.status(owner, jobId)).toMatchObject({ status: 'running' })
  })
})
