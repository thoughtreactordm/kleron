import { describe, it, expect } from 'vitest'
import { firstTextMatch, highlightTerms, scoreTextMatch, searchTerms } from '../textSearch'

describe('searchTerms', () => {
  it('lowercases and splits on whitespace', () => {
    expect(searchTerms('  Cache  Layer ')).toEqual(['cache', 'layer'])
    expect(searchTerms('   ')).toEqual([])
  })
})

describe('scoreTextMatch', () => {
  const doc = {
    title: 'Caching',
    name: 'caching.md',
    body: 'We cache the layer. Cache layer wins.'
  }

  it('weighs an exact title over a substring, plus name and body hits', () => {
    expect(scoreTextMatch(doc, ['caching']).score).toBe(50 + 5)
    // title substring 10 + name 5 + body 2
    expect(scoreTextMatch(doc, ['cach']).score).toBe(10 + 5 + 2)
  })

  it('scores nothing when no term appears', () => {
    expect(scoreTextMatch(doc, ['nope'])).toEqual({ score: 0, excerpt: '' })
  })

  it('boosts a phrase and centres the excerpt on it', () => {
    const hit = scoreTextMatch(
      { title: 'x', name: 'x.md', body: `${'filler '.repeat(30)}cache layer here` },
      ['cache', 'layer']
    )
    expect(hit.score).toBe(1 + 1 + 10)
    expect(hit.excerpt).toContain('cache layer here')
    expect(hit.excerpt.startsWith('…')).toBe(true)
  })
})

describe('firstTextMatch', () => {
  it('prefers the whole phrase, then the earliest term', () => {
    expect(firstTextMatch('layer, then Cache Layer', ['cache', 'layer'])).toEqual({
      index: 12,
      length: 11
    })
    expect(firstTextMatch('layer then cache', ['cache', 'layer'])).toEqual({ index: 0, length: 5 })
    expect(firstTextMatch('nothing', ['cache'])).toBeNull()
  })
})

describe('highlightTerms', () => {
  it('marks every case-insensitive occurrence', () => {
    expect(highlightTerms('A cat, a Cat.', ['cat'])).toEqual([
      { text: 'A ', match: false },
      { text: 'cat', match: true },
      { text: ', a ', match: false },
      { text: 'Cat', match: true },
      { text: '.', match: false }
    ])
  })
})
