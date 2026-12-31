import { tmpdir } from 'os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DelegateRunResult } from '../../services/delegate/runners'

// "Run again" starts a delegate from its saved tool call, in the same folder, once per press.

const HERE = tmpdir()

const h = vi.hoisted(() => ({
  enabled: true,
  placement: null as { cwd: string } | null,
  runs: [] as { taskId: string; task: { cwd?: string; subagent?: object } }[],
  input: null as unknown,
  runner: vi.fn(),
  broadcast: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'agents.delegator.enabled' ? h.enabled : undefined),
    getMode: () => 'advanced'
  }
}))
vi.mock('../../services/ChatDatabase', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getConversation: () => ({ placement: h.placement }),
  getSubagentRuns: () => h.runs,
  savedDelegateInput: () => h.input
}))
vi.mock('../../services/projectState', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPmRoot: () => tmpdir(),
  getCurrentProjectPath: () => tmpdir()
}))
vi.mock('../../services/windowBroadcast', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  broadcast: h.broadcast
}))
vi.mock('../../services/delegate', async () => {
  const { DelegateJobService } = await import('../../services/delegate/DelegateJobService')
  return {
    delegateJobService: new DelegateJobService((o) => h.runner(o)),
    resolveDelegateModel: async (o: { explicit?: string }) => ({
      id: o.explicit ?? 'ollama:default',
      source: 'explicit'
    })
  }
})

import { delegateJobService } from '../../services/delegate'
import { rerunDelegates } from '../rerunDelegates'

const failed: DelegateRunResult = { success: false, text: '', model: 'm', durationMs: 1 }

let conv = ''
let count = 0
beforeEach(() => {
  conv = `rerun-${++count}`
  h.enabled = true
  h.placement = { cwd: HERE }
  h.runs = [{ taskId: 'old-1', task: { cwd: HERE } }]
  h.input = {
    prompt: 'Audit the parser',
    model: 'ollama:m',
    files: ['a.ts'],
    needs: ['write'],
    jobKind: 'patch'
  }
  h.broadcast.mockClear()
  h.runner.mockReset()
  h.runner.mockImplementation(() => new Promise(() => {}))
})

describe('rerunDelegates', () => {
  it('starts a new job with the saved inputs, in the same folder', async () => {
    const [result] = await rerunDelegates(conv, ['old-1'])

    expect(result).toEqual({ id: 'old-1', jobId: expect.stringMatching(/^dlg-/) })
    expect(h.runner).toHaveBeenCalledTimes(1)
    expect(h.runner.mock.calls[0][0]).toMatchObject({
      id: 'ollama:m',
      jobId: result.jobId,
      prompt: 'Audit the parser',
      files: ['a.ts'],
      writable: true,
      cwd: HERE
    })
    expect(h.broadcast).toHaveBeenCalledWith('parser:event', [
      expect.objectContaining({ type: 'agent:task-started', agentId: `stream:${conv}` })
    ])
  })

  it('uses what was saved with the job when the chat saved no tool call', async () => {
    const call = { model: 'ollama:m', files: ['a.ts'], needs: ['write'] }
    h.input = null
    h.runs = [
      { taskId: 'old-1', task: { cwd: HERE, subagent: { prompt: 'Audit the parser', call } } }
    ]
    const [result] = await rerunDelegates(conv, ['old-1'])
    expect(result.jobId).toMatch(/^dlg-/)
    expect(h.runner.mock.calls[0][0]).toMatchObject({
      prompt: 'Audit the parser',
      files: ['a.ts'],
      writable: true
    })
    // The new job can be lost too.
    const [event] = h.broadcast.mock.calls.flatMap(([, events]) => events)
    expect(event.backgroundTask.subagent).toMatchObject({ prompt: 'Audit the parser', call })
  })

  it('gives the same job back when it is pressed twice', async () => {
    const [[first], [second]] = await Promise.all([
      rerunDelegates(conv, ['old-1']),
      rerunDelegates(conv, ['old-1'])
    ])
    const [third] = await rerunDelegates(conv, ['old-1', 'old-1'])

    expect(second.jobId).toBe(first.jobId)
    expect(third.jobId).toBe(first.jobId)
    expect(h.runner).toHaveBeenCalledTimes(1)
  })

  it('starts another one after the rerun failed', async () => {
    h.runner.mockResolvedValueOnce(failed)
    const [first] = await rerunDelegates(conv, ['old-1'])
    await vi.waitFor(() =>
      expect(delegateJobService.status(conv, first.jobId)).toMatchObject({ status: 'failed' })
    )

    const [second] = await rerunDelegates(conv, ['old-1'])
    expect(second.jobId).not.toBe(first.jobId)
    expect(h.runner).toHaveBeenCalledTimes(2)
  })

  it.each([
    [
      'its folder is gone',
      () => (h.runs = [{ taskId: 'old-1', task: { cwd: `${HERE}/gone-for-good` } }]),
      /no longer exists/
    ],
    [
      'the chat works somewhere else now',
      () => (h.placement = { cwd: `${HERE}/other` }),
      /now works in/
    ],
    ['its inputs were not saved', () => (h.input = null), /wasn't saved/],
    ['delegation is off', () => (h.enabled = false), /turned off/]
  ])('refuses when %s', async (_why, arrange, reason) => {
    arrange()
    const [result] = await rerunDelegates(conv, ['old-1'])
    expect(result).toEqual({ id: 'old-1', error: expect.stringMatching(reason) })
    expect(h.runner).not.toHaveBeenCalled()
  })

  it('runs an old job whose folder was not saved in the chat folder', async () => {
    h.runs = [{ taskId: 'old-1', task: {} }]
    await rerunDelegates(conv, ['old-1'])
    expect(h.runner.mock.calls[0][0]).toMatchObject({ cwd: HERE })
  })

  it('tells the agent about the new jobs on its next Kleron reply', async () => {
    const [{ jobId }] = await rerunDelegates(conv, ['old-1'])
    expect(delegateJobService.takeEarlierJobs(conv).map((job) => job.jobId)).toEqual([jobId])
  })

  it('leaves the check results the agent has not seen for its next Kleron reply', async () => {
    const owed = { jobId: 'old-1', conversationId: conv, label: 'x', status: 'done' as const }
    delegateJobService.restoreChecks([
      { ...owed, startedAt: 1, finishedAt: 2, cwd: HERE, calls: 1, writes: [] }
    ])
    await new Promise(setImmediate)
    await rerunDelegates(conv, ['old-1'])
    expect(delegateJobService.takeCheckReport(conv)).toContain('old-1')
  })
})
