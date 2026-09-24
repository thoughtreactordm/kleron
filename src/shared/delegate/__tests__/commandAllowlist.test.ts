import { describe, expect, it } from 'vitest'

import { DEFAULT_DELEGATE_COMMAND_ALLOWLIST, normalizeCommandAllowlist } from '../commandAllowlist'

describe('normalizeCommandAllowlist', () => {
  it('returns null for anything that is not an array, so callers fall back to the default', () => {
    expect(normalizeCommandAllowlist(undefined)).toBeNull()
    expect(normalizeCommandAllowlist(null)).toBeNull()
    expect(normalizeCommandAllowlist('npm run lint')).toBeNull()
    expect(normalizeCommandAllowlist({ 0: 'npm run lint' })).toBeNull()
  })

  it('keeps an empty array as an empty list (allow nothing is a deliberate choice)', () => {
    expect(normalizeCommandAllowlist([])).toEqual([])
  })

  it('trims, collapses inner spaces, drops empties and non-strings, dedupes case-insensitively, keeps order', () => {
    expect(
      normalizeCommandAllowlist([
        '  npm run lint ',
        'npx  vitest   run',
        '',
        '   ',
        42,
        null,
        'NPM RUN LINT',
        'npx tsc --noEmit'
      ])
    ).toEqual(['npm run lint', 'npx vitest run', 'npx tsc --noEmit'])
  })

  it('leaves the default list unchanged', () => {
    expect(normalizeCommandAllowlist([...DEFAULT_DELEGATE_COMMAND_ALLOWLIST])).toEqual([
      ...DEFAULT_DELEGATE_COMMAND_ALLOWLIST
    ])
  })
})
