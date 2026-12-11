// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { assertPublicHttpUrl, isPrivateOrReservedIp, parseExternalHttpUrl } from '../urlSafety'

describe('parseExternalHttpUrl', () => {
  it('accepts valid http and https URLs and returns the canonicalized form', () => {
    expect(parseExternalHttpUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(parseExternalHttpUrl('http://example.com')).toBe('http://example.com/')
  })

  it('rejects non-http(s) protocols and malformed URLs', () => {
    for (const bad of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,hi',
      'ftp://example.com/x',
      'mailto:user@example.com',
      'http://',
      'not a url',
      ''
    ]) {
      expect(parseExternalHttpUrl(bad)).toBeNull()
    }
  })
})

describe('isPrivateOrReservedIp', () => {
  it('flags loopback, RFC1918 private, link-local, CGNAT, and IPv6 local addresses', () => {
    for (const ip of [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      '[::1]',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'fe80::1%eth0',
      'ff02::1'
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true)
    }
  })

  it('allows public IPv4 and IPv6 addresses', () => {
    for (const ip of [
      '1.1.1.1',
      '8.8.8.8',
      '93.184.216.34',
      '172.32.0.1',
      '192.167.1.1',
      '2606:4700:4700::1111',
      '::ffff:93.184.216.34'
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false)
    }
  })
})

describe('assertPublicHttpUrl', () => {
  const publicLookup = async (): Promise<Array<{ address: string }>> => [
    { address: '93.184.216.34' }
  ]

  it('accepts public domains and public IP literals', async () => {
    const u1 = await assertPublicHttpUrl('https://cdn.example.com/img.png', publicLookup)
    expect(u1.hostname).toBe('cdn.example.com')

    const u2 = await assertPublicHttpUrl('https://93.184.216.34/img.png', publicLookup)
    expect(u2.hostname).toBe('93.184.216.34')
  })

  it('blocks localhost, private/loopback/link-local IP literals, and numeric encodings', async () => {
    for (const url of [
      'http://localhost/img.png',
      'http://app.localhost:8080/img.png',
      'http://printer.local/img.png',
      'http://127.0.0.1/img.png',
      'http://0x7f000001/img.png',
      'http://2130706433/img.png',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.1/img.png',
      'http://192.168.1.5/img.png',
      'http://[::1]/img.png',
      'http://[::ffff:127.0.0.1]/img.png',
      'http://[fe80::1]/img.png',
      'file:///etc/passwd'
    ]) {
      await expect(assertPublicHttpUrl(url, publicLookup), url).rejects.toThrow()
    }
  })

  it('blocks domains whose DNS resolves to a private or loopback IP', async () => {
    const privateLookup = async (): Promise<Array<{ address: string }>> => [
      { address: '93.184.216.34' },
      { address: '127.0.0.1' }
    ]
    await expect(
      assertPublicHttpUrl('https://rebind.example.com/img.png', privateLookup)
    ).rejects.toThrow(/local or private/)
  })
})
