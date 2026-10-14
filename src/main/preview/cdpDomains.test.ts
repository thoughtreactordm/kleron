import { describe, it, expect } from 'vitest'
import { CdpDomainRefs } from './cdpDomains'

describe('CdpDomainRefs', () => {
  it('reports only the first claim as needing an enable', () => {
    const refs = new CdpDomainRefs()
    expect(refs.acquire('Network', 'readback')).toBe(true)
    expect(refs.acquire('Network', 'insights')).toBe(false)
    // Re-claiming by the same owner is idempotent.
    expect(refs.acquire('Network', 'insights')).toBe(false)
  })

  it('keeps a domain on while another owner still holds it', () => {
    const refs = new CdpDomainRefs()
    refs.acquire('Network', 'readback')
    refs.acquire('Network', 'insights')
    // Closing the Insights panel must not blind the agent's network capture.
    expect(refs.release('Network', 'insights')).toBe(false)
    expect(refs.domains()).toEqual(['Network'])
    expect(refs.release('Network', 'readback')).toBe(true)
    expect(refs.domains()).toEqual([])
  })

  it('ignores releases from owners that never claimed', () => {
    const refs = new CdpDomainRefs()
    refs.acquire('Runtime', 'readback')
    expect(refs.release('Runtime', 'insights')).toBe(false)
    expect(refs.release('CSS', 'inspector')).toBe(false)
    expect(refs.domains()).toEqual(['Runtime'])
  })

  it('lists domains in first-claim order so a re-arm enables DOM before CSS', () => {
    const refs = new CdpDomainRefs()
    refs.acquire('DOM', 'inspector')
    refs.acquire('CSS', 'inspector')
    refs.acquire('DOM', 'picker')
    expect(refs.domains()).toEqual(['DOM', 'CSS'])
  })

  it('a released domain claimed again counts as a first claim', () => {
    const refs = new CdpDomainRefs()
    refs.acquire('Overlay', 'picker')
    refs.release('Overlay', 'picker')
    expect(refs.acquire('Overlay', 'picker')).toBe(true)
  })
})
