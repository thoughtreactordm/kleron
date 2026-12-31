import { tmpdir } from 'os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveOllamaRuntime, type OllamaRuntimeOverride } from '../../../../shared/ollamaRuntime'

// Host completions are short summaries, so a local model should not reason first.

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../SettingsService', () => ({
  settingsService: { get: () => undefined, getMode: () => 'advanced', onChange: () => () => {} }
}))

vi.mock('../../secretsHost', async (original) => ({
  ...(await original<typeof import('../../secretsHost')>()),
  secretsReady: async () => {}
}))
vi.mock('../router/resolveDelegate', async (original) => ({
  ...(await original<typeof import('../router/resolveDelegate')>()),
  resolveDelegate: async () => ({ id: 'ollama:qwen4:35b', source: 'default' })
}))

import { delegateJobService, hostCompletion } from '../index'
import { DelegateJobService } from '../DelegateJobService'

const done = { success: true, text: 'ok', model: 'm', durationMs: 1 }

async function startedWith(think?: boolean): Promise<Record<string, unknown>> {
  const start = vi.spyOn(delegateJobService, 'start').mockReturnValue('dlg-1')
  vi.spyOn(delegateJobService, 'await').mockResolvedValue(done as never)
  await hostCompletion({
    owner: 'task:summary',
    prompt: 'p',
    cwd: tmpdir(),
    hints: { taskClass: 'writing' },
    timeoutSeconds: 5,
    ...(think !== undefined && { think })
  })
  return start.mock.calls[0][0] as unknown as Record<string, unknown>
}

afterEach(() => vi.restoreAllMocks())

describe('hostCompletion', () => {
  it('asks a local model not to reason, as a default and not an override', async () => {
    const params = await startedWith()
    expect(params).toMatchObject({ steeringRuntime: { think: 'off' }, taskClass: 'writing' })
    expect(params).not.toHaveProperty('runtime')
  })

  it('lets a caller keep the reasoning', async () => {
    expect(await startedWith(true)).not.toHaveProperty('steeringRuntime')
  })

  it('keeps the default when the job moves to another model', async () => {
    const seen: Array<[string, OllamaRuntimeOverride | undefined]> = []
    const service = new DelegateJobService(async (opts) => {
      seen.push([opts.id, opts.steeringRuntime])
      return { ...done, success: seen.length > 1, model: opts.id }
    })
    const jobId = service.start({
      conversationId: 'c1',
      emit: () => {},
      model: 'claude:haiku',
      prompt: 'p',
      toolless: true,
      steeringRuntime: { think: 'off' },
      route: { model: 'claude:haiku', tier: 'cheap', reasons: [] } as never,
      escalation: { model: 'ollama:qwen4:35b', tier: 'local' }
    })
    await service.await('c1', jobId, 5)
    expect(seen).toEqual([
      ['claude:haiku', { think: 'off' }],
      ['ollama:qwen4:35b', { think: 'off' }]
    ])
  })

  it.each([
    ['a thinking model', {}, { thinking: true }, false],
    ['a model with levels only', {}, { thinking: true, thinkLevels: true }, 'low'],
    ['a profile that turns it on', { m: { think: 'on' } }, { thinking: true }, true],
    ['a model that cannot think', {}, { thinking: false }, undefined]
  ])('resolves for %s', (_name, profiles, facts, think) => {
    const fallbacks = { think: true }
    const runtime = resolveOllamaRuntime('m', 'delegate', profiles, fallbacks, facts, undefined, {
      think: 'off'
    })
    expect(runtime.think).toBe(think)
  })
})
