import { tmpdir } from 'os'
import { describe, expect, it, vi } from 'vitest'
import type { DelegateRunResult } from '../../services/delegate/runners'

// A session that comes back to a chat with delegate jobs hears about them once,
// on its first Kleron reply, whichever way that reply travels.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced' }
}))

vi.mock('../../services/delegate', async () => {
  const { DelegateJobService } = await import('../../services/delegate/DelegateJobService')
  return {
    delegateJobService: new DelegateJobService(
      (o) =>
        new Promise<DelegateRunResult>((resolve) => {
          if (o.prompt === 'quick') {
            resolve({ success: true, text: 'answer', model: 'm', durationMs: 1 })
          }
        })
    ),
    resolveDelegateModel: async () => ({ id: 'ollama:m', source: 'explicit' })
  }
})

import { delegateJobService } from '../../services/delegate'
import { clearKleronToolConversation, nudgeBlocks } from '../conversation'
import type { KleronTool, KleronToolContext } from '../core'
import { delegate, delegateAwait, delegateStatus } from '../delegate'
import { dispatchKleronTool } from '../index'

const ctx = (conversationId: string): KleronToolContext =>
  ({ conversationId, emit: () => {} }) as unknown as KleronToolContext

const start = (conversationId: string, prompt: string): string =>
  delegateJobService.start({ conversationId, emit: () => {}, model: 'ollama:m', prompt })

/** One finished and unread job, and one still running, from a session that ended. */
async function resumedChat(conversationId: string): Promise<{ done: string; running: string }> {
  delegateJobService.sessionStarted(conversationId)
  const done = start(conversationId, 'quick')
  const running = start(conversationId, 'slow')
  await vi.waitFor(() =>
    expect(delegateJobService.status(conversationId, done)).toMatchObject({ status: 'done' })
  )
  clearKleronToolConversation(conversationId)
  delegateJobService.sessionStarted(conversationId)
  return { done, running }
}

const LINE =
  '2 delegate jobs from before this session: 1 done (1 unread), 1 running. ' +
  'Use kleron_delegate_status.'
const otherTool = { name: 'kleron_wiki_list' } as KleronTool

describe('jobs from before this session', () => {
  it('are named once, on the first reply of any Kleron tool over MCP', async () => {
    await resumedChat('mcp')
    expect(await nudgeBlocks(otherTool, ctx('mcp'))).toEqual([`[Kleron delegates] ${LINE}`])
    expect(await nudgeBlocks(otherTool, ctx('mcp'))).toEqual([])
  })

  it('are named once in the HTTP loop, inside the JSON of a delegate reply', async () => {
    const { done } = await resumedChat('http')
    const first = await dispatchKleronTool('kleron_delegate_status', { jobId: done }, ctx('http'))
    expect(JSON.parse(first.content)).toMatchObject({ jobId: done, earlierJobs: LINE })
    const next = await dispatchKleronTool('kleron_delegate_status', { jobId: done }, ctx('http'))
    expect(JSON.parse(next.content)).not.toHaveProperty('earlierJobs')
  })

  it('ride the first kleron_delegate reply, which still parses', async () => {
    await resumedChat('spawn')
    const args = { prompt: 'slow' } as Parameters<typeof delegate.handler>[0]
    const reply = await delegate.handler(args, ctx('spawn'))
    expect(JSON.parse(reply.content)).toMatchObject({ status: 'started', earlierJobs: LINE })
  })

  it('can still be collected by their first ids', async () => {
    const { done } = await resumedChat('collect')
    const reply = await delegateAwait.handler({ jobId: done }, ctx('collect'))
    expect(JSON.parse(reply.content)).toMatchObject({ success: true, result: 'answer' })
  })

  it('are not announced to a session that goes on, as after a compaction', async () => {
    delegateJobService.sessionStarted('same')
    start('same', 'slow')
    expect(await nudgeBlocks(otherTool, ctx('same'))).toEqual([])
    expect(await nudgeBlocks(otherTool, ctx('same'))).toEqual([])
  })
})

describe('kleron_delegate_status without a job id', () => {
  it('answers a summary that replaces the line, and every job on request', async () => {
    const { done, running } = await resumedChat('status')
    const summary = JSON.parse((await delegateStatus.handler({}, ctx('status'))).content)
    expect(summary).toMatchObject({
      counts: { running: 1, queued: 0, done: 1, failed: 0, unread: 1 },
      unfinished: [{ jobId: running, status: 'running' }],
      unreadDone: done
    })
    expect(await nudgeBlocks(otherTool, ctx('status'))).toEqual([])

    const all = JSON.parse((await delegateStatus.handler({ all: true }, ctx('status'))).content)
    expect(all).toHaveLength(2)
  })
})
