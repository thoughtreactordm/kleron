import { describe, expect, it } from 'vitest'
import { delegateIdToAgentId, type AgentCatalogEntry } from '../agentId'

describe('delegateIdToAgentId (WS52-4)', () => {
  it('maps Claude CLI aliases and full model ids to catalog AgentConfig ids', () => {
    expect(delegateIdToAgentId('claude:haiku')).toBe('claude-haiku')
    expect(delegateIdToAgentId('claude:claude-haiku-4-5')).toBe('claude-haiku')
    expect(delegateIdToAgentId('claude:sonnet')).toBe('claude-sonnet')
    expect(delegateIdToAgentId('claude:claude-sonnet-4-6')).toBe('claude-sonnet')
    expect(delegateIdToAgentId('claude:claude-sonnet-5-5')).toBe('claude-sonnet-5.5')
    expect(delegateIdToAgentId('claude:claude-sonnet-5-6')).toBe('claude-sonnet-5.6')
    expect(delegateIdToAgentId('claude:opus')).toBe('claude-opus-5.6')
    expect(delegateIdToAgentId('claude:claude-opus-5-6')).toBe('claude-opus-5.6')
    expect(delegateIdToAgentId('claude:claude-opus-5-5')).toBe('claude-opus-5.5')
    expect(delegateIdToAgentId('claude:claude-opus-4-8')).toBe('claude-opus-4.8')
    expect(delegateIdToAgentId('claude:claude-opus-4-6[1m]')).toBe('claude-opus-4.6-1m')
  })

  it('maps Codex and Cursor delegate ids to catalog AgentConfig ids', () => {
    expect(delegateIdToAgentId('codex:gpt-5.4')).toBe('codex-gpt-5.4')
    expect(delegateIdToAgentId('codex:gpt-5.4-mini')).toBe('codex-gpt-5.4-mini')
    expect(delegateIdToAgentId('codex:gpt-5.3-codex')).toBe('codex-gpt-5.3-codex')
    expect(delegateIdToAgentId('codex:gpt-6-astra')).toBe('codex-gpt-6-astra')
    expect(delegateIdToAgentId('cursor:composer-2.5')).toBe('cursor-composer-2.5')
    expect(delegateIdToAgentId('cursor:grok-4.7')).toBe('cursor-grok-4.7')
    expect(delegateIdToAgentId('cursor:claude-sonnet-5-5')).toBe('cursor-sonnet-5.5')
    expect(delegateIdToAgentId('cursor:sonnet')).toBe('cursor-sonnet')
    expect(delegateIdToAgentId('cursor:opus')).toBe('cursor-opus-5.6')
    expect(delegateIdToAgentId('cursor:claude-opus-5-5')).toBe('cursor-opus-5.5')
  })

  it('preserves brand-qualified ids for OpenRouter, Vercel AI Gateway, and Ollama', () => {
    expect(delegateIdToAgentId('openrouter:anthropic/claude-sonnet-5.5')).toBe(
      'openrouter:anthropic/claude-sonnet-5.5'
    )
    expect(delegateIdToAgentId('vercel-gateway:anthropic/claude-haiku-4.5')).toBe(
      'vercel-gateway:anthropic/claude-haiku-4.5'
    )
    expect(delegateIdToAgentId('ollama:gemma4:latest')).toBe('ollama:gemma4:latest')
  })

  it('maps a Kiro delegate onto the Kiro chat agent for the same model', () => {
    expect(delegateIdToAgentId('kiro:claude-haiku-4.5')).toBe('kiro:claude-haiku-4.5')
  })

  it('returns null for malformed, unknown, or non-chat-mappable delegate ids', () => {
    expect(delegateIdToAgentId('')).toBeNull()
    expect(delegateIdToAgentId(null)).toBeNull()
    expect(delegateIdToAgentId(undefined)).toBeNull()
    expect(delegateIdToAgentId('claude-sonnet')).toBeNull()
    expect(delegateIdToAgentId('claude:')).toBeNull()
    expect(delegateIdToAgentId(':haiku')).toBeNull()
    expect(delegateIdToAgentId('claude:nonexistent-99')).toBeNull()
    expect(delegateIdToAgentId('codex:unknown-model')).toBeNull()
    expect(delegateIdToAgentId('cursor:unknown-model')).toBeNull()
    expect(delegateIdToAgentId('antigravity:gemini-4-neon-high')).toBeNull()
    expect(delegateIdToAgentId('kimi:kimi-k3')).toBeNull()
  })

  it('respects an explicit availableAgents list when provided', () => {
    const available: AgentCatalogEntry[] = [
      { id: 'claude-opus-4.8', brand: 'claude', model: 'claude-opus-4-8' },
      { id: 'claude-haiku', brand: 'claude', model: 'haiku' },
      { id: 'openrouter:openai/gpt-5', brand: 'openrouter', model: 'openai/gpt-5' }
    ]
    expect(delegateIdToAgentId('claude:opus', available)).toBe('claude-opus-4.8')
    expect(delegateIdToAgentId('claude:haiku', available)).toBe('claude-haiku')
    expect(delegateIdToAgentId('claude:sonnet', available)).toBeNull()
    expect(delegateIdToAgentId('openrouter:openai/gpt-5', available)).toBe(
      'openrouter:openai/gpt-5'
    )
    expect(delegateIdToAgentId('openrouter:other/model', available)).toBeNull()
  })
})
