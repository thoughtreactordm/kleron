/**
 * LM-01 smoke: barrel is electron-free and importable under vitest
 * (see vitest-no-electron-stub). Structural sanity only — no runtime.
 */
import { describe, expect, it } from 'vitest'
import {
  EXECUTOR_IDS,
  EXECUTOR_OPTIONS,
  EXECUTOR_SESSION_PREFIX,
  REMOTE_EXEC_CONTRACTS,
  isExecutorSessionId,
  isExecutorStreamTerminalId,
  executorLabel,
  executorOption,
  remoteExecContract,
  type Executor
} from '../index'

describe('shared/executors barrel', () => {
  it('exports executor ids + session-key guards', () => {
    expect(EXECUTOR_IDS.LOCAL_AGENT).toBe('local-agent')
    expect(EXECUTOR_IDS.DELEGATE).toBe('delegate')
    expect(EXECUTOR_IDS.CLAUDE_CLOUD).toBe('claude-cloud')
    expect(EXECUTOR_IDS.CODEX_CLOUD).toBe('codex-cloud')
    expect(EXECUTOR_SESSION_PREFIX).toBe('exec-')
    expect(isExecutorSessionId('exec-local-agent:run1')).toBe(true)
    expect(isExecutorSessionId('real-chat-id')).toBe(false)
    expect(isExecutorStreamTerminalId('stream:exec-local-agent:run1')).toBe(true)
    expect(isExecutorStreamTerminalId('stream:real-chat-id')).toBe(false)
  })

  it('exports LM-19 executor picker catalog covering all registry ids', () => {
    const ids = EXECUTOR_OPTIONS.map((o) => o.id)
    expect(ids).toEqual(Object.values(EXECUTOR_IDS))
    expect(executorOption(EXECUTOR_IDS.LOCAL_AGENT)?.locality).toBe('local')
    expect(executorOption(EXECUTOR_IDS.CLAUDE_CLOUD)?.locality).toBe('cloud')
    expect(executorLabel(EXECUTOR_IDS.DELEGATE)).toBe('Local model')
    expect(executorLabel('unknown-exec')).toBe('unknown-exec')
  })

  it('types an Executor dispatch→poll→cancel contract', async () => {
    const fake: Executor = {
      id: 'fake',
      async dispatch() {
        return { id: 'h1', executorId: 'fake' }
      },
      async poll() {
        return { handleId: 'h1', status: 'done', output: 'ok' }
      },
      async cancel() {
        return
      }
    }

    const handle = await fake.dispatch({
      runId: 'r1',
      prompt: 'hi'
    })
    const status = await fake.poll(handle)
    expect(status.status).toBe('done')
  })

  it('exposes RemoteExecContract recipes from the LM-16 spike', () => {
    expect(REMOTE_EXEC_CONTRACTS.length).toBeGreaterThanOrEqual(3)
    const bg = remoteExecContract('claude', 'claude-local-bg')
    expect(bg?.liveSmokeProven).toBe(true)
    expect(bg?.commands.dispatch).toContain('--bg')
    const codex = remoteExecContract('codex', 'codex-cloud')
    expect(codex?.commands.dispatch).toContain('codex cloud exec')
    expect(codex?.liveSmokeProven).toBe(false)
    expect(codex?.statusMap.ready).toBe('done')
    expect(codex?.statusMap.pending).toBe('pending')
    expect(codex?.statusMap.error).toBe('failed')
  })
})
