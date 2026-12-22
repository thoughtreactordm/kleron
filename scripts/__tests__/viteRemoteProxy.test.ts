import { describe, it, expect, vi } from 'vitest'
import { GATEWAY_ROUTES, isLoopbackAddr, gatewayProxy } from '../viteRemoteProxy'

/**
 * These guard the pin bypass closed in review round 11: with the dev server on
 * `--host`, the proxy is the first thing that can carry an off-box request to a
 * loopback-only gateway, and the identity strip is what stops a LAN peer
 * minting a tailnet login for itself.
 */

/** The shape `gatewayProxy` reaches for, with nothing else from http-proxy. */
function driveProxyReq(remoteAddress: string | undefined): {
  removeHeader: ReturnType<typeof vi.fn>
} {
  const handlers: Array<(outgoing: unknown, req: unknown) => void> = []
  const proxy = {
    on: (event: string, handler: (outgoing: unknown, req: unknown) => void) => {
      if (event === 'proxyReq') handlers.push(handler)
    }
  }
  const options = gatewayProxy('http://127.0.0.1:47821')
  options.configure?.(proxy as never, options as never)
  expect(handlers).toHaveLength(1)

  const outgoing = { removeHeader: vi.fn() }
  handlers[0]?.(outgoing, { socket: { remoteAddress } })
  return outgoing
}

describe('isLoopbackAddr', () => {
  it('accepts this machine, in either family and in the mapped form', () => {
    expect(isLoopbackAddr('127.0.0.1')).toBe(true)
    expect(isLoopbackAddr('::ffff:127.0.0.1')).toBe(true)
    expect(isLoopbackAddr('::1')).toBe(true)
    // The whole 127/8 block is loopback, not just .0.1.
    expect(isLoopbackAddr('127.0.0.2')).toBe(true)
  })

  it('refuses a peer that is not this machine', () => {
    expect(isLoopbackAddr('::ffff:192.168.1.5')).toBe(false)
    expect(isLoopbackAddr('192.168.1.5')).toBe(false)
    // A tailnet address is still a remote peer: Serve itself connects from
    // loopback, so a request arriving from 100.64/10 did not come through it.
    expect(isLoopbackAddr('100.64.0.1')).toBe(false)
    expect(isLoopbackAddr('10.0.0.1')).toBe(false)
  })

  it('treats an unknown peer as remote', () => {
    expect(isLoopbackAddr(undefined)).toBe(false)
    expect(isLoopbackAddr('')).toBe(false)
  })
})

describe('gatewayProxy', () => {
  it('keeps the browser Host, so the gateway can refuse a direct request', () => {
    // `changeOrigin` would rewrite Host to the target, which is loopback — the
    // exact thing the pin refuses.
    expect(gatewayProxy('http://127.0.0.1:47821').changeOrigin).toBeUndefined()
    expect(gatewayProxy('http://127.0.0.1:47821').target).toBe('http://127.0.0.1:47821')
  })

  it('leaves a loopback peer its tailnet identity', () => {
    expect(driveProxyReq('::ffff:127.0.0.1').removeHeader).not.toHaveBeenCalled()
  })

  it('strips the tailnet identity a remote peer sent for itself', () => {
    expect(driveProxyReq('::ffff:192.168.1.5').removeHeader).toHaveBeenCalledWith(
      'tailscale-user-login'
    )
  })

  it('strips it when the peer is unknown', () => {
    expect(driveProxyReq(undefined).removeHeader).toHaveBeenCalledWith('tailscale-user-login')
  })
})

describe('GATEWAY_ROUTES', () => {
  it('covers every route the gateway answers', () => {
    // RemoteGateway 404s anything else, so a route missing here is a route the
    // client cannot reach same-origin.
    expect([...GATEWAY_ROUTES]).toEqual(['/pair', '/session', '/events', '/rpc'])
  })
})
