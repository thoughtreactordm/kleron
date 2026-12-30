// @vitest-environment node
//
// The pairing QR's address (spec-kleron-remote §3.2): the tailnet name from
// `tailscale status --json`, and the URL a phone's camera opens.
import { describe, expect, it } from 'vitest'
import { pairingUrl, parseTailnetHost } from '../tailnet'

describe('parseTailnetHost', () => {
  it('reads Self.DNSName and drops its trailing dot', () => {
    const json = JSON.stringify({ Self: { DNSName: 'desktop.tail1234.ts.net.' } })
    expect(parseTailnetHost(json)).toBe('desktop.tail1234.ts.net')
  })

  it.each([
    ['not JSON', 'tailscale is stopped'],
    ['no Self', '{}'],
    ['an empty name, as when logged out', JSON.stringify({ Self: { DNSName: '' } })],
    ['a name that is not MagicDNS', JSON.stringify({ Self: { DNSName: 'desktop.lan.' } })]
  ])('gives no host for %s, so Settings shows the code alone', (_label, json) => {
    expect(parseTailnetHost(json)).toBeNull()
  })
})

describe('pairingUrl', () => {
  it('puts the code in the fragment, never the path or the query', () => {
    // A fragment is not sent to the server, so the code stays out of logs.
    // And not `/pair#…`: `/pair` is the gateway's POST route.
    expect(pairingUrl('desktop.tail1234.ts.net', '042917')).toBe(
      'https://desktop.tail1234.ts.net/#pair=042917'
    )
  })
})
