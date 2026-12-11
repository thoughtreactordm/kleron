import { describe, expect, it } from 'vitest'
import type { AgentConfig } from '@renderer/types'
import { resolveFamiliarThreadModel } from '../useSquadThreads'

const AGENTS: AgentConfig[] = [
  {
    id: 'claude-sonnet',
    label: 'Claude Sonnet',
    icon: 'simple-icons:anthropic',
    brand: 'claude',
    model: 'sonnet',
    cliCommand: 'claude',
    shell: 'bash',
    headlessFlags: '',
    supportsEffort: true
  },
  {
    id: 'claude-opus-4.8',
    label: 'Claude Opus 4.8',
    icon: 'simple-icons:anthropic',
    brand: 'claude',
    model: 'claude-opus-4-8',
    cliCommand: 'claude',
    shell: 'bash',
    headlessFlags: '',
    supportsEffort: true
  },
  {
    id: 'codex-gpt-5.4',
    label: 'GPT 5.4',
    icon: 'simple-icons:openai',
    brand: 'openai',
    model: 'gpt-5.4',
    cliCommand: 'codex',
    shell: 'bash',
    headlessFlags: '',
    supportsEffort: true
  },
  {
    id: 'openrouter:anthropic/claude-sonnet-5.5',
    label: 'Claude Sonnet 5.5',
    icon: 'simple-icons:openrouter',
    brand: 'openrouter',
    model: 'anthropic/claude-sonnet-5.5',
    cliCommand: '',
    shell: 'bash',
    headlessFlags: '',
    supportsEffort: false
  }
]

const forBrand = (brand: string): AgentConfig | null =>
  AGENTS.find((a) => (a.brand ?? 'claude') === brand) ?? null

const DEFAULTS = {
  defaultAgent: 'claude-sonnet',
  defaultEffort: 'medium' as const,
  chatDefaultModel: 'claude-opus-4.8'
}

describe('resolveFamiliarThreadModel', () => {
  it('respects familiar.agent in catalog AgentConfig.id format', () => {
    expect(
      resolveFamiliarThreadModel(
        AGENTS,
        forBrand,
        { agent: 'codex-gpt-5.4', effort: 'max' },
        DEFAULTS
      )
    ).toEqual({
      agentId: 'codex-gpt-5.4',
      effort: 'xhigh' // Claude-only 'max' clamped on Codex
    })

    expect(
      resolveFamiliarThreadModel(
        AGENTS,
        forBrand,
        { agent: 'openrouter:anthropic/claude-sonnet-5.5', effort: 'high' },
        DEFAULTS
      )
    ).toEqual({
      agentId: 'openrouter:anthropic/claude-sonnet-5.5',
      effort: null // agent does not support effort
    })
  })

  it('respects legacy brand:model and bare brand strings', () => {
    expect(
      resolveFamiliarThreadModel(AGENTS, forBrand, { agent: 'claude:sonnet' }, DEFAULTS)
    ).toEqual({
      agentId: 'claude-sonnet',
      effort: 'medium'
    })

    expect(
      resolveFamiliarThreadModel(AGENTS, forBrand, { agent: 'openai:gpt-5.4' }, DEFAULTS)
    ).toEqual({
      agentId: 'codex-gpt-5.4',
      effort: 'medium'
    })
  })

  it('falls back to Squad default agent & effort when familiar.agent is null', () => {
    expect(resolveFamiliarThreadModel(AGENTS, forBrand, { agent: null }, DEFAULTS)).toEqual({
      agentId: 'claude-sonnet',
      effort: 'medium'
    })
  })
})
