import { describe, expect, it } from 'vitest'
import { chooseSpace } from '../boot'
import { fetchRemoteSession } from '../shim/ipc'
import { RemoteUnpaired } from '../shim/events'
import type { RemoteSpaceInfo } from '@shared/remote/types'

/**
 * What the client addresses at boot, and what it does when the desktop will
 * not answer (spec-kleron-remote §3.8, R1-6; review round 18).
 *
 * `smoke:remote` covers the happy path in a browser but is not part of `gate`,
 * and it never sees a saved space that has since been closed — the case that
 * would otherwise 403 every call with no way back.
 */
const KLERON: RemoteSpaceInfo = { id: 'space-a', name: 'kleron', visible: true }
const DOCS: RemoteSpaceInfo = { id: 'space-b', name: 'Docs', visible: false }

function response(status: number, body: unknown = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('chooseSpace', () => {
  it('takes the space this device was last switched to', () => {
    expect(chooseSpace('space-b', [KLERON, DOCS])).toBe(DOCS)
  })

  it('falls back to the visible space when the saved one has been closed', () => {
    // Otherwise every call would be refused — `requestSpace` 403s a space that
    // is not live — and the person would have no way to pick another.
    expect(chooseSpace('space-gone', [KLERON, DOCS])).toBe(KLERON)
  })

  it('takes the visible space on a device that has never switched', () => {
    expect(chooseSpace(undefined, [DOCS, KLERON])).toBe(KLERON)
  })

  it('takes the first space when none is visible, as when the desktop is on the Hub', () => {
    expect(chooseSpace(undefined, [DOCS])).toBe(DOCS)
  })

  it('answers nothing when the desktop has no space open', () => {
    // The caller turns this into one message rather than a refusal per call.
    expect(chooseSpace('space-b', [])).toBeNull()
  })
})

describe('fetchRemoteSession', () => {
  const ok = { device: { scope: 'read' }, spaces: [KLERON] }

  it('reads the desktop details without naming a space', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const doFetch = ((url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return Promise.resolve(response(200, ok))
    }) as unknown as typeof fetch
    await expect(fetchRemoteSession('https://desk.ts.net', 'tok', doFetch)).resolves.toMatchObject({
      spaces: [KLERON]
    })
    expect(calls[0].url).toBe('https://desk.ts.net/session')
    const headers = calls[0].init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer tok')
    expect(headers['X-Kleron-Space']).toBeUndefined()
  })

  it('reports a revoked device as unpaired, which retrying cannot fix', async () => {
    // The client clears its token and asks to pair again on this one, rather
    // than showing a failure screen it can never get past (review).
    const doFetch = (() => Promise.resolve(response(401, { error: 'Not paired' }))) as typeof fetch
    await expect(fetchRemoteSession('https://desk.ts.net', 'tok', doFetch)).rejects.toBeInstanceOf(
      RemoteUnpaired
    )
  })

  it('reports anything else as a failure to retry, not an unpairing', async () => {
    // A desktop that is asleep, restarting, or behind a tunnel that just
    // dropped. Clearing the token here would make the person pair again for
    // nothing.
    const doFetch = (() => Promise.resolve(response(503))) as typeof fetch
    const err = await fetchRemoteSession('https://desk.ts.net', 'tok', doFetch).catch(
      (e: unknown) => e
    )
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(RemoteUnpaired)
    expect((err as Error).message).toMatch(/HTTP 503/)
  })
})
