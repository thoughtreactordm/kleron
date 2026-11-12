import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { agentModelLabel, useAgentConfig } from '../useAgentConfig'
import type { AgentConfig } from '@renderer/types'

/** A catalogue entry with only what the lookup reads. */
const entry = (
  id: string,
  label: string,
  model: string,
  brand: AgentConfig['brand']
): AgentConfig => ({ id, label, model, brand, cliCommand: 'x', shell: 'powershell' }) as AgentConfig

const CATALOGUE: AgentConfig[] = [
  entry('claude-opus-4.6-1m', 'Opus 4.6 (1M)', 'claude-opus-4-6[1m]', 'claude'),
  entry('claude-opus-4.6', 'Opus 4.6', 'claude-opus-4-6', 'claude'),
  entry('claude-haiku', 'Haiku', 'haiku', 'claude'),
  entry('cursor-gpt-5.5', 'GPT 5.5 (Cursor)', 'gpt-5.5', 'cursor'),
  entry('codex-gpt-5.5', 'GPT 5.5', 'gpt-5.5', 'openai'),
  entry(
    'openrouter:claude-sonnet-4-5',
    'Claude Sonnet 4.5 (OpenRouter)',
    'claude-sonnet-4-5',
    'openrouter'
  ),
  entry('claude-sonnet-4.5', 'Sonnet 4.5', 'claude-sonnet-4-5', 'claude'),
  entry(
    'antigravity:gemini-3.8-flash-high',
    'Gemini 3.8 Flash (High)',
    'gemini-3.8-flash-high',
    'antigravity'
  )
]

describe('agentModelLabel', () => {
  it.each([undefined, null, '', '   ', 'inherit', 'Inherit', 'MODEL_PLACEHOLDER_M318', 'unknown'])(
    'names nothing for %j',
    (model) => {
      expect(agentModelLabel(model, CATALOGUE)).toBeUndefined()
    }
  )

  it('ignores the <synthetic> filler the CLI stamps on its own lines', () => {
    expect(agentModelLabel('<synthetic>', CATALOGUE)).toBeUndefined()
  })

  it('drops a brand prefix and uses it as the brand hint', () => {
    expect(agentModelLabel('antigravity:gemini-3.8-flash-high', CATALOGUE)).toBe(
      'Gemini 3.8 Flash (High)'
    )
    expect(agentModelLabel('claude:claude-opus-4-6', CATALOGUE)).toBe('Opus 4.6')
    // `codex:` names the `openai` catalogue brand.
    expect(agentModelLabel('codex:gpt-5.5', CATALOGUE)).toBe('GPT 5.5')
  })

  it('leaves ids with their own colon alone when the prefix is not a brand', () => {
    expect(agentModelLabel('qwen3:8b', CATALOGUE)).toBeUndefined()
  })

  it('lets a recognised prefix decide the brand over the argument', () => {
    expect(agentModelLabel('openrouter:claude-sonnet-4-5', CATALOGUE, 'claude')).toBe(
      'Claude Sonnet 4.5 (OpenRouter)'
    )
    expect(agentModelLabel('claude:claude-sonnet-4-5', CATALOGUE, 'openrouter')).toBe('Sonnet 4.5')
    // No prefix: the argument still breaks the tie.
    expect(agentModelLabel('claude-sonnet-4-5', CATALOGUE, 'openrouter')).toBe(
      'Claude Sonnet 4.5 (OpenRouter)'
    )
  })

  it('derives a label for the older version-before-family claude ids', () => {
    expect(agentModelLabel('claude-3-5-sonnet-20241022', [])).toBe('Sonnet 3.5')
    expect(agentModelLabel('claude-3-opus-20240229', [])).toBe('Opus 3')
    expect(agentModelLabel('claude-3-5-haiku', [])).toBe('Haiku 3.5')
    // A catalogue match still wins over derivation.
    expect(
      agentModelLabel('claude-3-5-sonnet-20241022', [
        entry('x', 'My Sonnet', 'claude-3-5-sonnet', 'claude')
      ])
    ).toBe('My Sonnet')
  })

  it('prefers the entry of the same brand when several share a model', () => {
    expect(agentModelLabel('gpt-5.5', CATALOGUE, 'cursor')).toBe('GPT 5.5 (Cursor)')
    expect(agentModelLabel('gpt-5.5', CATALOGUE, 'openai')).toBe('GPT 5.5')
    expect(agentModelLabel('gpt-5.5', CATALOGUE)).toBe('GPT 5.5 (Cursor)')
  })

  it('matches the [1m] id exactly, and strips it when only the plain id is known', () => {
    expect(agentModelLabel('claude-opus-4-6[1m]', CATALOGUE)).toBe('Opus 4.6 (1M)')
    expect(agentModelLabel('claude-opus-4-6', CATALOGUE)).toBe('Opus 4.6')
    expect(agentModelLabel('claude-opus-4-6-20260101[1m]', CATALOGUE)).toBe('Opus 4.6')
  })

  it('strips a trailing -YYYYMMDD', () => {
    expect(agentModelLabel('claude-opus-4-6-20260101', CATALOGUE)).toBe('Opus 4.6')
    expect(agentModelLabel('claude-haiku-4-5-20251001', CATALOGUE)).toBe('Haiku 4.5')
  })

  it('shows the family name for a bare alias, or the catalogue label when it has one', () => {
    expect(agentModelLabel('sonnet', CATALOGUE)).toBe('Sonnet')
    expect(agentModelLabel('opus', CATALOGUE)).toBe('Opus')
    expect(agentModelLabel('fable', CATALOGUE)).toBe('Fable')
    expect(agentModelLabel('haiku', CATALOGUE)).toBe('Haiku')
    expect(agentModelLabel('haiku', [])).toBe('Haiku')
  })

  it('derives a label for a claude id the catalogue does not list', () => {
    expect(agentModelLabel('claude-haiku-5-5', CATALOGUE)).toBe('Haiku 5.5')
    expect(agentModelLabel('claude-sonnet-5', CATALOGUE)).toBe('Sonnet 5')
    expect(agentModelLabel('claude-fable-5-2', [])).toBe('Fable 5.2')
    expect(agentModelLabel('claude-opus-5-5[1m]', [])).toBe('Opus 5.5')
  })

  it('names nothing for a non-Claude id missing from the catalogue', () => {
    expect(agentModelLabel('gpt-9-unlisted', CATALOGUE)).toBeUndefined()
    expect(agentModelLabel('gemini-9-unlisted', CATALOGUE)).toBeUndefined()
  })
})

describe('useAgentConfig().modelLabel', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('resolves against the real catalogue', () => {
    const { modelLabel } = useAgentConfig()
    expect(modelLabel('claude-sonnet-5-5')).toBe('Sonnet 5.5')
    expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2')
    expect(modelLabel('claude-haiku-5-5')).toBe('Haiku 5.5')
    expect(modelLabel('sonnet')).toBe('Sonnet')
  })
})
