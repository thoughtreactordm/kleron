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
    const err = unavailableError('antigravity:argon-4', {
      ok: false,
      reason: 'not in the catalog',
      available: [
        { id: 'antigravity:gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
        { id: 'antigravity:gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' }
      ]
    })
    expect(err).toBeInstanceOf(DelegateIdError)
    expect(err.kind).toBe('unavailable')
    expect(err.message).toBe(
      'Delegate "antigravity:argon-4" is not available: not in the catalog. Pass one of these ' +
        'exact ids instead — antigravity can run: antigravity:gemini-4-argon-high ' +
        '(Gemini 4 Argon (High)), antigravity:gemini-3.8-flash-high (Gemini 3.8 Flash (High)).'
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
      brand: 'antigravity',
      source: 'catalog',
      ids: [{ id: 'antigravity:gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' }]
    },
    { brand: 'ollama', source: 'catalog', ids: [] },
    { brand: 'openrouter', source: 'featured', ids: [{ id: 'openrouter:qwen/qwen3-coder' }] },
    { brand: 'claude', source: 'aliases', ids: [{ id: 'claude:haiku' }] },
    { brand: 'codex', source: 'none', ids: [] }
  ]

  it('lists each brand by source, saying when a catalog is not loaded or absent', () => {
    const text = describeDelegateIds(KNOWN)
    expect(text).toContain(
      'antigravity: antigravity:gemini-4-argon-medium (Gemini 4 Argon (Medium))'
    )
    expect(text).toContain('ollama: catalog not loaded yet')
    expect(text).toContain(
      'openrouter (featured; the full catalog has many more): openrouter:qwen/qwen3-coder'
    )
    expect(text).toContain('claude (CLI aliases; a full model id works too): claude:haiku')
    expect(text).toContain('codex: any model id its CLI accepts')
    expect(text).toMatch(/Never guess or abbreviate an id/)
  })

  it('still tells the orchestrator how a miss behaves when nothing is set up', () => {
    const text = describeDelegateIds([])
    expect(text).toContain('no delegate brand is set up on this machine')
    expect(text).toMatch(/error lists the ids that brand can run/)
  })
})
