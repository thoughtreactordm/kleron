import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '../../stores/__tests__/_harness'
import { useGitStore } from '@renderer/stores/git'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { useGitActions } from '../useGitActions'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

let h: ApiMock

beforeEach(async () => {
  h = setupHarness()
  vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
  vi.mocked(notifyError).mockClear()
  await useSettingsStore().set('ollama.enabled', true)
  useGitStore().stagedFiles = [{ path: 'a.ts', status: 'M' }] as never
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function draftError(error: { type: string; message: string }): Promise<string | undefined> {
  Object.assign(h.api, {
    gitStagedDiff: vi.fn(async () => 'diff'),
    ollamaListModels: vi.fn(async () => ({ ok: true, result: [] })),
    ollamaGenerate: vi.fn(async () => ({ ok: false, error }))
  })
  await useGitActions().draftCommitMessage()
  return vi.mocked(notifyError).mock.calls[0]?.[0].description
}

describe('a commit draft that fails', () => {
  it.each([
    ['QUARANTINED', 'gemma3:4b is quarantined until you review it.'],
    ['TIMEOUT', 'Ollama did not respond in time. Try again.'],
    ['OLLAMA_DISABLED', 'Local models are turned off.']
  ])('gives the reason for %s', async (type, message) => {
    expect(await draftError({ type, message })).toBe(message)
  })

  it('points a missing model and an unknown error at the settings', async () => {
    expect(await draftError({ type: 'MODEL_NOT_FOUND', message: 'x' })).toMatch(/^Model not found/)
    vi.mocked(notifyError).mockClear()
    expect(await draftError({ type: 'UNKNOWN', message: 'fetch failed' })).toMatch(
      /^Could not reach Ollama/
    )
  })
})
