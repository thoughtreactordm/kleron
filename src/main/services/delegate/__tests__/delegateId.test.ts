import { describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_DELEGATE_NOTE,
  DELEGATE_BRANDS,
  DelegateIdError,
  KIRO_DELEGATE_NOTE,
  parseDelegateId,
  pickDelegateId,
  setAntigravityDelegateGate,
  setKiroDelegateGate
} from '../delegateId'

describe('parseDelegateId', () => {
  it('splits on the first colon, preserving colons in the model id', () => {
    expect(parseDelegateId('ollama:qwen3:8b')).toEqual({ brand: 'ollama', model: 'qwen3:8b' })
    expect(parseDelegateId('claude:haiku')).toEqual({ brand: 'claude', model: 'haiku' })
  })

  it('parses the HTTP gateway brands, keeping slashes and later colons in the model', () => {
    expect(parseDelegateId('openrouter:anthropic/claude-haiku-4.5')).toEqual({
      brand: 'openrouter',
      model: 'anthropic/claude-haiku-4.5'
    })
    expect(parseDelegateId('openrouter:meta-llama/llama-3.3-70b-instruct:free')).toEqual({
      brand: 'openrouter',
      model: 'meta-llama/llama-3.3-70b-instruct:free'
    })
    expect(parseDelegateId('vercel-gateway:openai/gpt-5-nano')).toEqual({
      brand: 'vercel-gateway',
      model: 'openai/gpt-5-nano'
    })
  })

  it('parses the Codex and Cursor CLI brands', () => {
    expect(parseDelegateId('codex:gpt-5.3-codex')).toEqual({
      brand: 'codex',
      model: 'gpt-5.3-codex'
    })
    expect(parseDelegateId('cursor:composer-2.5')).toEqual({
      brand: 'cursor',
      model: 'composer-2.5'
    })
  })

  it('refuses Antigravity when the delegate gate is closed (WS40-1/3)', () => {
    setAntigravityDelegateGate(() => false)
    try {
      parseDelegateId('antigravity:gemini-4-argon-medium')
      expect.unreachable('antigravity ids must not parse while the gate is closed')
    } catch (err) {
      expect(err).toBeInstanceOf(DelegateIdError)
      expect((err as DelegateIdError).kind).toBe('excluded')
      expect((err as DelegateIdError).note).toBe(ANTIGRAVITY_DELEGATE_NOTE)
      expect((err as Error).message).toMatch(/Google account, Gemini API key, or Vertex/)
      expect((err as Error).message).toMatch(/Settings → Providers → Antigravity/)
    }
    expect(() => pickDelegateId(undefined, 'antigravity:gemini-3')).toThrow(
      /Settings → Providers → Antigravity/
    )
  })

  it('parses Antigravity once a key or Vertex sign-in opens the gate (WS40-3)', () => {
    setAntigravityDelegateGate(() => true)
    try {
      expect(DELEGATE_BRANDS).toContain('antigravity')
      expect(parseDelegateId('antigravity:gemini-3.1-pro-low')).toEqual({
        brand: 'antigravity',
        model: 'gemini-3.1-pro-low'
      })
    } finally {
      setAntigravityDelegateGate(() => false)
    }
  })

  it('refuses Kiro until a usable Kiro CLI opens the gate', () => {
    try {
      parseDelegateId('kiro:auto')
      expect.unreachable('kiro ids must not parse while the gate is closed')
    } catch (err) {
      expect(err).toMatchObject({ kind: 'excluded', note: KIRO_DELEGATE_NOTE })
      expect((err as Error).message).toMatch(/kiro-cli login/)
    }
    setKiroDelegateGate(() => true)
    try {
      expect(parseDelegateId('kiro:claude-haiku-4.5')).toEqual({
        brand: 'kiro',
        model: 'claude-haiku-4.5'
      })
    } finally {
      setKiroDelegateGate(() => false)
    }
  })

  it('still rejects HTTP brands without a wired delegate provider', () => {
    expect(() => parseDelegateId('kimi:kimi-k2')).toThrow(DelegateIdError)
  })

  it('trims surrounding whitespace', () => {
    expect(parseDelegateId('  ollama:llama3  ')).toEqual({ brand: 'ollama', model: 'llama3' })
  })

  it('rejects a missing colon as malformed', () => {
    expect(() => parseDelegateId('qwen3')).toThrow(DelegateIdError)
    try {
      parseDelegateId('qwen3')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('malformed')
    }
  })

  it('rejects an unknown brand', () => {
    try {
      parseDelegateId('gpt:4o')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('unknown-brand')
      expect((err as Error).message).toMatch(/ollama, openrouter, vercel-gateway, claude/)
    }
  })

  it('rejects an empty model', () => {
    try {
      parseDelegateId('claude:')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('empty-model')
    }
  })

  it('rejects a leading colon (empty brand) as malformed', () => {
    try {
      parseDelegateId(':haiku')
    } catch (err) {
      expect((err as DelegateIdError).kind).toBe('malformed')
    }
  })
})

describe('pickDelegateId', () => {
  it('prefers an explicit id over the configured default', () => {
    expect(pickDelegateId('claude:haiku', 'ollama:llama3')).toBe('claude:haiku')
  })

  it('falls back to the configured default when no explicit id', () => {
    expect(pickDelegateId(undefined, 'ollama:llama3')).toBe('ollama:llama3')
    expect(pickDelegateId('  ', 'ollama:llama3')).toBe('ollama:llama3')
  })

  it('returns the canonical form, so padded input still matches ladder and roster ids', () => {
    expect(pickDelegateId(' ollama : qwen3:8b ')).toBe('ollama:qwen3:8b')
    expect(pickDelegateId(undefined, 'claude: haiku')).toBe('claude:haiku')
  })

  it('returns null when neither is set', () => {
    expect(pickDelegateId()).toBeNull()
    expect(pickDelegateId('', '')).toBeNull()
  })

  it('validates the chosen id, throwing on a malformed default', () => {
    expect(() => pickDelegateId(undefined, 'garbage')).toThrow(DelegateIdError)
    expect(() => pickDelegateId('gpt:4o')).toThrow(DelegateIdError)
  })
})
