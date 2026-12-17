import { describe, expect, it } from 'vitest'
import { assertStoreValueSize } from './storeKeys'

// WS31-1: per-folder worktree keys keep every value small, but the per-value
// guard itself must survive unchanged.
describe('assertStoreValueSize (WS31-1)', () => {
  it('rejects a value over 64 KB', () => {
    expect(() => assertStoreValueSize({ blob: 'x'.repeat(70 * 1024) })).toThrow(
      'Store value exceeds maximum size (64 KB)'
    )
  })

  it('accepts a value under 64 KB', () => {
    expect(() => assertStoreValueSize([{ path: '/proj/wt', status: 'running' }])).not.toThrow()
  })

  it('counts bytes, not UTF-16 code units, for multi-byte text', () => {
    // 40k two-byte characters: 40k code units (under by length), 80k bytes (over).
    expect(() => assertStoreValueSize({ blob: 'é'.repeat(40_000) })).toThrow(
      'Store value exceeds maximum size (64 KB)'
    )
  })
})
