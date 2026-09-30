import { describe, expect, it } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

import { useAgentConfig, usesStreamSession } from '../useAgentConfig'
import type { AgentConfig } from '@renderer/types'

describe('useAgentConfig', () => {
  it('registers the complete GPT 5.6 family for Codex', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const codexModels = agents.value
      .filter((agent) => agent.id.startsWith('codex-gpt-5.6-'))
      .map((agent) => agent.model)

    expect(codexModels).toEqual(['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'])
  })

  it('registers Grok 4.7 for Cursor CLI', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const grok = agents.value.filter((a) => a.id.startsWith('cursor-grok-')).map((a) => a.model)

    expect(grok).toEqual(['grok-4.7', 'grok-4.6', 'grok-4.5'])
  })

  it('registers the GPT-6 family for both Codex and Cursor', () => {
    setActivePinia(createPinia())

    const { agents } = useAgentConfig()
    const gpt6 = (prefix: string): (string | undefined)[] =>
      agents.value.filter((a) => a.id.startsWith(prefix)).map((a) => a.model)

    expect(gpt6('codex-gpt-6-')).toEqual(['gpt-6-astra', 'gpt-6-astra-pro'])
    expect(gpt6('cursor-gpt-6-')).toEqual(['gpt-6-astra', 'gpt-6-astra-pro'])
  })

  it('defaultAgent resolves to chat.defaultModel and never defaults to a metered model', () => {
    setActivePinia(createPinia())

    const { defaultAgent } = useAgentConfig()
    expect(defaultAgent.value?.metered).not.toBe(true)
    expect(defaultAgent.value?.id).toBe('claude-sonnet')
  })

  it('getAgentById synthesizes provisional Antigravity agent when models catalog is empty', () => {
    setActivePinia(createPinia())

    const { getAgentById } = useAgentConfig()
    const provisional = getAgentById('antigravity:gemini-3-flash-agent')
    expect(provisional).toBeDefined()
    expect(provisional?.brand).toBe('antigravity')
    expect(provisional?.model).toBe('gemini-3-flash-agent')
  })
})

describe('usesStreamSession', () => {
  type Settings = Parameters<typeof usesStreamSession>[1]
  const settingsWith = (...on: string[]): Settings =>
    ({ get: (key: string) => on.includes(key) }) as unknown as Settings
  const agent = (fields: Partial<AgentConfig>): AgentConfig =>
    ({ id: 'a', label: 'a', model: 'm', ...fields }) as AgentConfig

  it('is false without an agent', () => {
    expect(usesStreamSession(undefined, settingsWith())).toBe(false)
  })

  it('follows chat.claudeStreamInput for stream-input agents', () => {
    const claude = agent({ brand: 'claude', supportsStreamInput: true })
    expect(usesStreamSession(claude, settingsWith('chat.claudeStreamInput'))).toBe(true)
    expect(usesStreamSession(claude, settingsWith())).toBe(false)
  })

  it('is always true for http-agentic and Antigravity agents', () => {
    expect(usesStreamSession(agent({ brand: 'ollama' }), settingsWith())).toBe(true)
    expect(usesStreamSession(agent({ brand: 'antigravity' }), settingsWith())).toBe(true)
  })

  it('follows chat.codexMultiTurn for resume-exec adapters', () => {
    const codex = agent({ brand: 'openai' })
    expect(usesStreamSession(codex, settingsWith('chat.codexMultiTurn'))).toBe(true)
    expect(usesStreamSession(codex, settingsWith())).toBe(false)
  })

  it('builds the provisional Antigravity agent like a discovered one', () => {
    setActivePinia(createPinia())
    expect(useAgentConfig().getAgentById('antigravity:m-1')).toMatchObject({
      id: 'antigravity:m-1',
      label: 'm-1',
      model: 'm-1',
      brand: 'antigravity',
      supportsToolUse: true
    })
  })
})
