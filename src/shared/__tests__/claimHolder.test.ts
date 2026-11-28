import { describe, expect, it } from 'vitest'
import { describeClaimHolder, describeRestoreFailures } from '../spaces'

describe('describeClaimHolder (H28, WS35-19)', () => {
  it('names the build and pid that hold a claim', () => {
    expect(describeClaimHolder({ pid: 1234, build: 'packaged' })).toBe(
      'the packaged Kleron (pid 1234)'
    )
    expect(describeClaimHolder({ pid: 99, build: 'dev' })).toBe('a dev build of Kleron (pid 99)')
  })

  it('falls back for a claim without a build, or no known holder', () => {
    expect(describeClaimHolder({ pid: 7 })).toBe('another Kleron window (pid 7)')
    expect(describeClaimHolder(null)).toBe('another Kleron window')
  })

  it('names the holder in the startup restore notice', () => {
    expect(
      describeRestoreFailures([
        { name: 'kleron', reason: 'claimed', holder: { pid: 42, build: 'dev' } }
      ]).description
    ).toBe('It is open in a dev build of Kleron (pid 42). It is under Inactive in the Hub.')
  })
})
