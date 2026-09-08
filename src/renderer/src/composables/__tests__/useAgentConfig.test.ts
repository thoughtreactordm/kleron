import { describe, expect, it } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

import { useAgentConfig } from '../useAgentConfig'

describe('useAgentConfig', () => {
  it('registers the complete GPT 5.6 family for Codex', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const codexModels = agents.value
      .filter((agent) => agent.id.startsWith('codex-gpt-5.6-'))
      .map((agent) => agent.model)

    expect(codexModels).toEqual(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])
  })

  it('registers the GPT-6 family for both Codex and Cursor', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const gpt6 = (prefix: string): (string | undefined)[] =>
      agents.value.filter((a) => a.id.startsWith(prefix)).map((a) => a.model)

    expect(gpt6('codex-gpt-6-')).toEqual(['gpt-6-astra', 'gpt-6-astra-pro'])
    expect(gpt6('cursor-gpt-6-')).toEqual(['gpt-6-astra', 'gpt-6-astra-pro'])
  })
})
