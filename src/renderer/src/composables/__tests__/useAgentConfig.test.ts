import { describe, expect, it } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

import { SETTINGS_DEFAULTS } from '@shared/settings/schema'
import { useAgentConfig } from '../useAgentConfig'

describe('useAgentConfig', () => {
  it('registers the complete GPT 5.6 family for Codex and Pi', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const codexModels = agents.value
      .filter((agent) => agent.id.startsWith('codex-gpt-5.6-'))
      .map((agent) => agent.model)

    expect(codexModels).toEqual(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])

    const piModels = SETTINGS_DEFAULTS['pi.models']
      .filter((model) => model.id.startsWith('openai-codex/gpt-5.6-'))
      .map((model) => model.id)

    expect(piModels).toEqual([
      'openai-codex/gpt-5.6-sol',
      'openai-codex/gpt-5.6-terra',
      'openai-codex/gpt-5.6-luna'
    ])
  })
})
