import { describe, expect, it } from 'vitest'
import { DelegateIdError } from '../delegateId'
import {
  describeDelegateIds,
  formatIdList,
  MAX_LISTED_IDS,
  unavailableError,
  type KnownDelegateIds
} from '../modelIds'

describe('formatIdList', () => {
  it('shows labels in parentheses and cuts long lists with a count', () => {
    expect(formatIdList([{ id: 'a:x', label: 'X' }, { id: 'a:y' }])).toBe('a:x (X), a:y')
    const many = Array.from({ length: MAX_LISTED_IDS + 3 }, (_, i) => ({ id: `a:m${i}` }))
    const out = formatIdList(many)
    expect(out.endsWith(', and 3 more')).toBe(true)
    expect(out).not.toContain(`a:m${MAX_LISTED_IDS}`)
  })
})

describe('unavailableError', () => {
  it('names the reason and the brand with its exact runnable ids', () => {
    const err = unavailableError('openrouter:qwen/qwen4', {
      ok: false,
      reason: 'not in the catalog',
      available: [
        { id: 'openrouter:qwen/qwen3-coder', label: 'Qwen3 Coder' },
        { id: 'openrouter:z-ai/glm-5', label: 'GLM 5' }
      ]
    })
    expect(err).toBeInstanceOf(DelegateIdError)
    expect(err.kind).toBe('unavailable')
    expect(err.message).toBe(
      'Delegate "openrouter:qwen/qwen4" is not available: not in the catalog. Pass one of these ' +
        'exact ids instead — openrouter can run: openrouter:qwen/qwen3-coder ' +
        '(Qwen3 Coder), openrouter:z-ai/glm-5 (GLM 5).'
    )
  })

  it('stops at the reason when the brand has no list to offer', () => {
    const err = unavailableError('codex:gpt-9', { ok: false, reason: 'codex CLI not installed' })
    expect(err.message).toBe('Delegate "codex:gpt-9" is not available: codex CLI not installed.')
  })
})

describe('describeDelegateIds', () => {
  const KNOWN: KnownDelegateIds[] = [
    {
      brand: 'vercel-gateway',
      source: 'catalog',
      ids: [{ id: 'vercel-gateway:openai/gpt-5-nano', label: 'GPT-5 Nano' }]
    },
    { brand: 'ollama', source: 'catalog', ids: [] },
    { brand: 'openrouter', source: 'featured', ids: [{ id: 'openrouter:qwen/qwen3-coder' }] },
    { brand: 'claude', source: 'aliases', ids: [{ id: 'claude:haiku' }] },
    { brand: 'codex', source: 'known', ids: [{ id: 'codex:gpt-5.4' }] },
    { brand: 'cursor', source: 'none', ids: [] }
  ]

  it('lists each brand by source, saying when a catalog is not loaded or absent', () => {
    const text = describeDelegateIds(KNOWN)
    expect(text).toContain('vercel-gateway: vercel-gateway:openai/gpt-5-nano (GPT-5 Nano)')
    expect(text).toContain('ollama: catalog not loaded yet')
    expect(text).toContain(
      'openrouter (featured; the full catalog has many more): openrouter:qwen/qwen3-coder'
    )
    expect(text).toContain('claude (CLI aliases; a full model id works too): claude:haiku')
    expect(text).toContain(
      'codex (known CLI models; other ids its CLI accepts work too): codex:gpt-5.4'
    )
    expect(text).toContain('cursor: any model id its CLI accepts')
    expect(text).toMatch(/Never guess or abbreviate an id/)
  })

  it('still tells the orchestrator how a miss behaves when nothing is set up', () => {
    const text = describeDelegateIds([])
    expect(text).toContain('no delegate brand is set up on this machine')
    expect(text).toMatch(/error lists the ids that brand can run/)
  })
})
