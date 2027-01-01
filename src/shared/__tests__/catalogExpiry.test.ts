import { describe, expect, it } from 'vitest'
import { daysUntilExpiry, expiryReason, releasesBehind } from '../catalog/expiry'

const DAY = 86_400_000
const now = Date.parse('2027-12-20T00:00:00.000Z')
const daysAgo = (days: number): string => new Date(now - days * DAY).toISOString()

describe('releasesBehind', () => {
  it.each([
    ['0.35.2', '0.35.0', 0],
    ['0.34.9', '0.35.0', 1],
    ['0.33.0', '0.35.0', 2],
    ['v0.33.1-rc0', '0.35.0', 2],
    ['0.36.0', '0.35.0', 0],
    ['1.9.0', '2.0.0', 1],
    ['1.2.0', '1.40.0', 0],
    ['1.2.0', '3.0.0', 2],
    ['0.99.0', '1.0.0', 1],
    ['0.99.0', '2.0.0', 2],
    ['2.0.0', '0.35.0', 0]
  ])('%s against %s is %i', (measured, current, behind) => {
    expect(releasesBehind(measured, current)).toBe(behind)
  })

  it.each([
    ['nightly', '0.35.0'],
    ['0.33.0', 'unknown'],
    ['', '']
  ])('is unknown for %j against %j', (measured, current) => {
    expect(releasesBehind(measured, current)).toBeUndefined()
  })
})

describe('expiryReason', () => {
  it('keeps a row for 12 months', () => {
    expect(expiryReason({ measuredAt: daysAgo(364) }, { now })).toBeUndefined()
    expect(expiryReason({ measuredAt: daysAgo(366) }, { now })).toMatch(/over 12 months ago/)
  })

  it('expires a recent row two releases behind, naming both versions', () => {
    const row = { measuredAt: daysAgo(3), engineVersion: '0.33.0' }
    expect(expiryReason(row, { now, engineVersion: '0.34.0' })).toBeUndefined()
    expect(expiryReason(row, { now, engineVersion: '0.35.1' })).toBe(
      'It was measured on Ollama 0.33.0, 2 releases before your 0.35.1.'
    )
  })

  it.each([
    [undefined, '0.35.0'],
    ['0.33.0', null],
    ['garbled', '0.35.0'],
    ['0.33.0', 'garbled']
  ])('goes by age alone for engine %j against %j', (engineVersion, current) => {
    const row = { measuredAt: daysAgo(3), ...(engineVersion && { engineVersion }) }
    expect(expiryReason(row, { now, engineVersion: current })).toBeUndefined()
  })
})

describe('daysUntilExpiry', () => {
  it('counts down to zero and below', () => {
    expect(daysUntilExpiry(daysAgo(300), now)).toBe(65)
    expect(daysUntilExpiry(daysAgo(366), now)).toBeLessThan(0)
  })
})
