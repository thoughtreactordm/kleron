import { ref } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { setupHarness } from '@renderer/stores/__tests__/_harness'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import type { AgentConfig } from '@renderer/types'
import { useOllamaModels } from '../useOllamaModels'
import { OLLAMA_CTX_STEPS, useComposerTuning } from '../useComposerTuning'

describe('useComposerTuning', () => {
  it('labels a context size between two stops with its real value', () => {
    setupHarness()
    useSettingsStore().set('ollama.numCtx', 28672)
    const { ctxIndex, ctxValueLabel } = useComposerTuning(ref('conv-1'))
    expect(ctxValueLabel.value).toBe('28k')
    expect(OLLAMA_CTX_STEPS[ctxIndex.value]).toBe(32768)
  })

  it('offers what each local model can do about thinking', async () => {
    const h = setupHarness()
    useSettingsStore().set('ollama.enabled', true)
    const caps: Record<string, { thinking: boolean; thinkLevels?: boolean }> = {
      'toggle:4b': { thinking: true },
      'levels:20b': { thinking: true, thinkLevels: true },
      'plain:1b': { thinking: false }
    }
    h.api.ollamaListModels = vi.fn(async () => ({
      ok: true,
      result: Object.keys(caps).map((name) => ({ name, size: 1, modified_at: '' }))
    }))
    h.api.ollamaModelCapabilities = vi.fn(async (model: string) => ({
      tools: true,
      ...caps[model]
    }))
    await useOllamaModels().listInstalled()
    const chat = useChatStore()
    const tuning = useComposerTuning(ref('conv-1'))
    const labelsFor = async (model: string): Promise<string[]> => {
      chat.setComposerAgent('conv-1', { id: `ollama:${model}` } as AgentConfig)
      await flushPromises()
      return tuning.showEffort.value ? tuning.effortOptions.value.map((o) => o.label) : []
    }

    expect(await labelsFor('toggle:4b')).toEqual(['Default', 'Off', 'On'])
    expect(tuning.effortTitle.value).toBe('Thinking')
    expect(chat.agentConfigFor('conv-1')).toBe(chat.agentConfigFor('conv-1'))
    tuning.setEffort('none')
    expect(tuning.effortLabel.value).toBe('Thinking off')
    expect(await labelsFor('levels:20b')).toEqual(['Default', 'Low', 'Medium', 'High'])
    expect(tuning.effortLabel.value).toBe('Default')
    expect(await labelsFor('plain:1b')).toEqual([])
  })
})
