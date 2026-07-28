import { describe, it, expect } from 'vitest'
import type { WikiIndexEntry } from '@shared/wiki'
import {
  isVaultPath,
  matchWikilinkPrefix,
  buildInsertText,
  filterEntries
} from './wikiCompletionMatching'

const wikiDoc: WikiIndexEntry = { name: 'architecture', title: 'Architecture', kind: 'wiki' }
const cardEntry: WikiIndexEntry = {
  name: '01ABC-do-the-thing',
  title: 'Do the thing',
  kind: 'card'
}

describe('isVaultPath', () => {
  it('matches wiki vault paths', () => {
    expect(isVaultPath('/home/me/proj/.kleron/wiki/architecture.md')).toBe(true)
  })

  it('matches board card paths', () => {
    expect(isVaultPath('/home/me/proj/.kleron/board/01ABC-do-the-thing.md')).toBe(true)
  })

  it('normalises Windows separators', () => {
    expect(isVaultPath('C:\\proj\\.kleron\\wiki\\notes.md')).toBe(true)
  })

  it('rejects non-vault markdown', () => {
    expect(isVaultPath('/home/me/proj/README.md')).toBe(false)
    expect(isVaultPath('/home/me/proj/docs/.kleron-notes/x.md')).toBe(false)
  })
})

describe('matchWikilinkPrefix', () => {
  it('returns null with no open bracket pair', () => {
    expect(matchWikilinkPrefix('just some text')).toBeNull()
    expect(matchWikilinkPrefix('a single [ bracket')).toBeNull()
  })

  it('matches an empty query right after `[[`', () => {
    const m = matchWikilinkPrefix('see [[')
    expect(m).toEqual({ query: '', bracketColumn: 5 })
  })

  it('captures the in-progress query', () => {
    const m = matchWikilinkPrefix('see [[arch')
    expect(m).toEqual({ query: 'arch', bracketColumn: 5 })
  })

  it('reports a 1-based column at the first `[`', () => {
    // 'x [[a' → `[[` starts at index 2 → column 3
    const m = matchWikilinkPrefix('x [[a')
    expect(m?.bracketColumn).toBe(3)
  })

  it('uses the LAST open pair on the line', () => {
    const m = matchWikilinkPrefix('[[done]] and [[new')
    expect(m).toEqual({ query: 'new', bracketColumn: 14 })
  })

  it('returns null when the link is already closed', () => {
    expect(matchWikilinkPrefix('[[done]]')).toBeNull()
  })

  it('returns null when a stray `]` follows the open', () => {
    expect(matchWikilinkPrefix('[[par]tial')).toBeNull()
  })
})

describe('buildInsertText', () => {
  it('emits alias syntax when title differs from name', () => {
    expect(buildInsertText(wikiDoc)).toBe('[[architecture|Architecture]]')
    expect(buildInsertText(cardEntry)).toBe('[[01ABC-do-the-thing|Do the thing]]')
  })

  it('drops the alias when title equals name', () => {
    expect(buildInsertText({ name: 'notes', title: 'notes', kind: 'wiki' })).toBe('[[notes]]')
  })

  it('drops the alias when title is empty', () => {
    expect(buildInsertText({ name: 'notes', title: '', kind: 'wiki' })).toBe('[[notes]]')
  })

  it('always closes the link', () => {
    expect(buildInsertText(wikiDoc).endsWith(']]')).toBe(true)
  })
})

describe('filterEntries', () => {
  const entries = [wikiDoc, cardEntry]

  it('returns everything for an empty query', () => {
    expect(filterEntries(entries, '')).toHaveLength(2)
    expect(filterEntries(entries, '   ')).toHaveLength(2)
  })

  it('matches on name (case-insensitive)', () => {
    expect(filterEntries(entries, 'ARCH')).toEqual([wikiDoc])
  })

  it('matches on title', () => {
    expect(filterEntries(entries, 'thing')).toEqual([cardEntry])
  })

  it('returns nothing when no entry matches', () => {
    expect(filterEntries(entries, 'zzz')).toEqual([])
  })
})
