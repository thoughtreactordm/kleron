import type { ProxyOptions } from 'vite'

/**
 * The dev server's proxy to a running RemoteGateway (spec-kleron-remote §2,
 * Origins, round 11).
 *
 * `src/remote/vite.config.ts` serves the remote client and proxies the
 * gateway's four routes to it, which is what keeps a phone same-origin with the
 * API — the gateway's CORS allowlist is the Capacitor origins plus loopback, so
 * a page loaded from a LAN IP or a MagicDNS name could not call it directly.
 *
 * It lives here, tested, rather than inline in the config because the header
 * strip below is the only thing standing between `--host` and a bypass of the
 * gateway's tailnet pin.
 */

/** The gateway routes the dev server forwards rather than serving itself. */
export const GATEWAY_ROUTES = ['/pair', '/session', '/events', '/rpc'] as const

/**
 * Whether a socket's peer is this machine. Node reports an IPv4 peer on a
 * dual-stack listener in the mapped form (`::ffff:127.0.0.1`), so that prefix
 * comes off before the test — without it every loopback request over IPv4
 * would read as remote.
 */
export function isLoopbackAddr(address: string | undefined): boolean {
  if (!address) return false
  const name = address.replace(/^::ffff:/, '')
  return name === '::1' || name.startsWith('127.')
}

/**
 * The proxy entry for one gateway route.
 *
 * Two things here are load-bearing, both for the tailnet pin:
 *
 * - `changeOrigin` stays off (the default), so the browser's own `Host` reaches
 *   the gateway. A pinned device whose request admits to a loopback `Host` is
 *   refused, because that is a request which did not come through Serve.
 * - `Tailscale-User-Login` is stripped from any request whose own peer is not
 *   loopback. The gateway trusts that header because, until this proxy existed,
 *   only a local process could reach the port at all — so with `--host` a LAN
 *   peer holding a stolen device token could otherwise send both headers itself
 *   and walk straight past the pin. Serve connects from loopback, so a genuine
 *   tailnet request keeps its identity and a LAN peer cannot mint one.
 */
export function gatewayProxy(target: string): ProxyOptions {
  return {
    target,
    configure: (proxy) => {
      proxy.on('proxyReq', (outgoing, req) => {
        if (!isLoopbackAddr(req.socket.remoteAddress)) {
          outgoing.removeHeader('tailscale-user-login')
        }
      })
    }
  }
}
