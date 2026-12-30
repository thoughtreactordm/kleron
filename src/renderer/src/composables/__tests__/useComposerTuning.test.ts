import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { setupHarness } from '@renderer/stores/__tests__/_harness'
import { useSettingsStore } from '@renderer/stores/settings'
import { OLLAMA_CTX_STEPS, useComposerTuning } from '../useComposerTuning'

describe('useComposerTuning', () => {
  it('labels a context size between two stops with its real value', () => {
    setupHarness()
    useSettingsStore().set('ollama.numCtx', 28672)
    const { ctxIndex, ctxValueLabel } = useComposerTuning(ref('conv-1'))
    expect(ctxValueLabel.value).toBe('28k')
    expect(OLLAMA_CTX_STEPS[ctxIndex.value]).toBe(32768)
  })
})
