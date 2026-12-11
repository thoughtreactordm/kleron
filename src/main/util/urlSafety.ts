import dns from 'node:dns'
import net from 'node:net'

/**
 * Validate a URL before handing it to `shell.openExternal`. Only `http:` and
 * `https:` pass, and the canonicalised `URL.toString()` form is returned so
 * Electron never receives an unparsed string.
 */
export function parseExternalHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed.toString()
  } catch {
    // malformed URL: refuse to open externally
    return null
  }
}

/** True when an IPv4 dotted-quad belongs to loopback, private, link-local, or reserved space. */
function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts
  if (a === 0) return true // 0.0.0.0/8 (unspecified / current network)
  if (a === 10) return true // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && parts[2] === 0) return true // 192.0.0.0/24 (IETF)
  if (a === 192 && b === 168) return true // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 (benchmarking)
  if (a >= 224) return true // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false
}

/** Expand an IPv6 address into 8 16-bit groups, or return null if invalid. */
function expandIpv6(raw: string): number[] | null {
  // Strip zone ID (e.g. fe80::1%eth0)
  const ip = raw.split('%')[0].toLowerCase()
  const halves = ip.split('::')
  if (halves.length > 2) return null

  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const tokens = side.split(':')
    const out: number[] = []
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]
      if (tok.includes('.')) {
        // Embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
        if (i !== tokens.length - 1) return null
        const v4 = tok.split('.').map(Number)
        if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null
        }
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null
        out.push(parseInt(tok, 16))
      }
    }
    return out
  }

  const left = parseSide(halves[0])
  const right = halves.length === 2 ? parseSide(halves[1]) : []
  if (!left || !right) return null

  if (halves.length === 1) {
    return left.length === 8 ? left : null
  }
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...Array<number>(missing).fill(0), ...right]
}

/** True when an IPv4 or IPv6 literal is loopback, private, link-local, or otherwise non-public. */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.startsWith('[') && rawIp.endsWith(']') ? rawIp.slice(1, -1) : rawIp
  const version = net.isIP(ip.split('%')[0])
  if (version === 4) return isPrivateOrReservedIpv4(ip)
  if (version !== 6) return true

  const groups = expandIpv6(ip)
  if (!groups) return true

  // :: (unspecified) and ::1 (loopback)
  const leadingZero =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  if (leadingZero && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return true

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const v4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`
    return isPrivateOrReservedIpv4(v4)
  }

  // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast)
  if ((groups[0] & 0xfe00) === 0xfc00) return true
  if ((groups[0] & 0xffc0) === 0xfe80) return true
  if ((groups[0] & 0xff00) === 0xff00) return true

  return false
}

export type HostLookupFn = (hostname: string) => Promise<Array<{ address: string }>>

const defaultLookup: HostLookupFn = (hostname) => dns.promises.lookup(hostname, { all: true })

/**
 * Verify that `rawUrl` is a public `http:` or `https:` URL that does not
 * target loopback, private, or link-local addresses (directly or via DNS).
 * Throws a user-facing error when blocked.
 */
export async function assertPublicHttpUrl(
  rawUrl: string,
  lookup: HostLookupFn = defaultLookup
): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error("That image's address is invalid.")
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error("That image's address can't be downloaded.")
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Refused to download an image from a local or private network address.')
  }

  if (net.isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new Error('Refused to download an image from a local or private network address.')
    }
    return parsed
  }

  let addresses: Array<{ address: string }>
  try {
    addresses = await lookup(host)
  } catch {
    throw new Error(`Couldn't resolve host "${host}".`)
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateOrReservedIp(a.address))) {
    throw new Error('Refused to download an image from a local or private network address.')
  }

  return parsed
}
