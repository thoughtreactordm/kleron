/**
 * This machine's tailnet name, for the pairing QR (spec-kleron-remote §3.2).
 *
 * Read from `tailscale status --json` (`Self.DNSName`, which carries a trailing
 * dot). Null whenever it can't be had — no CLI, logged out, a slow daemon — so
 * Settings falls back to the typed code rather than showing a QR that points
 * nowhere.
 */
import { promisify } from 'util'
import { execFile } from '../platform/process'
import { resolveExecutable } from '../platform/executable'

const execFileAsync = promisify(execFile)

/** Pull the MagicDNS name out of `tailscale status --json` output. */
export function parseTailnetHost(statusJson: string): string | null {
  try {
    const parsed = JSON.parse(statusJson) as { Self?: { DNSName?: unknown } }
    const name = parsed.Self?.DNSName
    if (typeof name !== 'string') return null
    const host = name.replace(/\.$/, '')
    return host.endsWith('.ts.net') ? host : null
  } catch {
    // Not JSON: an old CLI, or an error printed to stdout. No QR, typed code.
    return null
  }
}

export async function tailnetHost(): Promise<string | null> {
  const cli = resolveExecutable('tailscale')
  if (!cli) return null
  try {
    const { stdout } = await execFileAsync(cli, ['status', '--json'], { timeout: 3000 })
    return parseTailnetHost(stdout)
  } catch (err) {
    console.warn('[remote] could not read the tailnet name for the pairing QR', {
      error: String(err)
    })
    return null
  }
}

/**
 * The page a phone opens by scanning the QR: the client at the tailnet name,
 * with the code in the fragment so it never reaches a server log. Not
 * `/pair#…`, which the spec first named: `/pair` is the gateway's POST route,
 * and the dev server proxies it there, so opening it in a browser is a 404.
 */
export function pairingUrl(host: string, code: string): string {
  return `https://${host}/#pair=${code}`
}
