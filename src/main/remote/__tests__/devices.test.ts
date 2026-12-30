// @vitest-environment node
//
// The device registry (spec-kleron-remote §3.2). These are the security
// behaviours of pairing: a code works once, it expires, guessing is locked out,
// and a revoke sticks.
import { mkdtempSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RemoteDeviceStore, toSummary } from '../devices'

let dir: string
let store: RemoteDeviceStore

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kleron-remote-'))
  store = new RemoteDeviceStore(join(dir, 'devices.json'))
})

afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function pair(name = 'Pixel'): { token: string; id: string } {
  const { code } = store.createPairingCode('read')
  const result = store.redeem(code, name, null)
  if ('error' in result) throw new Error(result.error)
  return { token: result.token, id: result.device.id }
}

describe('pairing codes', () => {
  it('works exactly once', () => {
    const { code } = store.createPairingCode('read')
    expect(store.redeem(code, 'Pixel', null)).not.toHaveProperty('error')
    expect(store.redeem(code, 'Pixel again', null)).toHaveProperty('error')
    expect(store.list()).toHaveLength(1)
  })

  it('expires after its window', () => {
    vi.useFakeTimers()
    const { code } = store.createPairingCode('read')
    vi.advanceTimersByTime(2 * 60 * 1000 + 1)
    expect(store.pairingPending()).toBe(false)
    expect(store.redeem(code, 'Pixel', null)).toHaveProperty('error')
  })

  it('replaces a code already pending, so only the QR on screen works', () => {
    const first = store.createPairingCode('read')
    store.createPairingCode('control')
    expect(store.redeem(first.code, 'Pixel', null)).toHaveProperty('error')
  })

  it('locks out after five wrong attempts, and the right code then fails too', () => {
    const { code } = store.createPairingCode('read')
    for (let i = 0; i < 5; i++) {
      expect(store.redeem('00'.repeat(16), 'Attacker', null)).toHaveProperty('error')
    }
    const refused = store.redeem(code, 'Pixel', null)
    expect(refused).toHaveProperty('error')
    expect((refused as { error: string }).error).toMatch(/Too many failed attempts/)
  })

  it('carries the scope the pairing was opened with', () => {
    const { code } = store.createPairingCode('control')
    const result = store.redeem(code, 'Pixel', null)
    expect('error' in result ? null : result.device.scope).toBe('control')
  })

  it('is six digits, so it can be typed on a phone', () => {
    for (let i = 0; i < 50; i++) {
      expect(store.createPairingCode('read').code).toMatch(/^\d{6}$/)
    }
  })

  it('redeems with the space or dash a person types between the halves', () => {
    const { code } = store.createPairingCode('read')
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`
    expect(store.redeem(spaced, 'Pixel', null)).not.toHaveProperty('error')
    const next = store.createPairingCode('read')
    const dashed = `${next.code.slice(0, 3)}-${next.code.slice(3)}`
    expect(store.redeem(dashed, 'Pixel 2', null)).not.toHaveProperty('error')
  })

  it('closes the window on lockout, so guesses never carry over to a later code', () => {
    // Six digits are safe only because guessing is capped per code: five
    // misses spend the code itself, not just the next five minutes.
    vi.useFakeTimers()
    const { code } = store.createPairingCode('read')
    for (let i = 0; i < 5; i++) store.redeem('xxxxxx', 'Attacker', null)
    expect(store.pairingPending()).toBe(false)
    vi.advanceTimersByTime(5 * 60 * 1000 + 1)
    const refused = store.redeem(code, 'Pixel', null)
    expect((refused as { error: string }).error).toMatch(/No pairing is open/)
  })

  it('lets the owner pair again right after a lockout', () => {
    // The jam this closes: a lockout runs longer than a code lives, so a
    // carried-over lockout meant every code the owner opened next was refused
    // before it could expire — five junk guesses from any tailnet peer, every
    // five minutes, and pairing was shut indefinitely.
    store.createPairingCode('read')
    for (let i = 0; i < 5; i++) store.redeem('000000', 'Attacker', null)
    // The window is shut and the lockout is running.
    expect(store.pairingPending()).toBe(false)
    const { code } = store.createPairingCode('read')
    expect(store.redeem(code, 'Pixel', null)).not.toHaveProperty('error')
  })

  it('does not carry part-spent guesses into the next code', () => {
    const first = store.createPairingCode('read')
    for (let i = 0; i < 4; i++) store.redeem('000000', 'Attacker', null)
    expect(store.pairingPending()).toBe(true)
    const next = store.createPairingCode('read')
    expect(next.code).not.toBe(first.code)
    // One miss against the new code must not be the fifth of the old one.
    expect(store.redeem('000000', 'Attacker', null)).toHaveProperty('error')
    expect(store.pairingPending()).toBe(true)
    expect(store.redeem(next.code, 'Pixel', null)).not.toHaveProperty('error')
  })

  it('never reissues the code it replaces', () => {
    const first = store.createPairingCode('read')
    for (let i = 0; i < 20; i++) {
      expect(store.createPairingCode('read').code).not.toBe(first.code)
    }
  })

  it('cancelling closes the window', () => {
    const { code } = store.createPairingCode('read')
    store.cancelPairing()
    expect(store.redeem(code, 'Pixel', null)).toHaveProperty('error')
  })
})

describe('tokens', () => {
  it('finds the device a token belongs to, and no other', () => {
    const a = pair('A')
    const b = pair('B')
    expect(store.byToken(a.token)?.id).toBe(a.id)
    expect(store.byToken(b.token)?.id).toBe(b.id)
    expect(store.byToken('not-a-token')).toBeNull()
  })

  it('never writes the token itself to disk', () => {
    const { token } = pair()
    const onDisk = readFileSync(join(dir, 'devices.json'), 'utf-8')
    expect(onDisk).not.toContain(token)
    expect(onDisk).toContain('tokenHash')
  })

  it('writes the device file 0600', () => {
    pair()
    // Owner read/write only: the hashes are not secrets, but the device list is
    // nobody else's business.
    expect(statSync(join(dir, 'devices.json')).mode & 0o777).toBe(0o600)
  })

  it('stops working once the device is revoked', () => {
    const { token, id } = pair()
    expect(store.revoke(id)).toBe(true)
    expect(store.byToken(token)).toBeNull()
    expect(store.revoke(id)).toBe(false)
  })

  it('revokeAll clears every device and any pending code', () => {
    pair('A')
    pair('B')
    store.createPairingCode('read')
    store.revokeAll()
    expect(store.list()).toEqual([])
    expect(store.pairingPending()).toBe(false)
  })

  it('survives a reload from disk', () => {
    const { token, id } = pair()
    const reloaded = new RemoteDeviceStore(join(dir, 'devices.json'))
    expect(reloaded.byToken(token)?.id).toBe(id)
  })
})

describe('what leaves the store', () => {
  it('summaries carry exactly the declared fields, and no token hash', () => {
    const { token } = pair()
    const [summary] = store.list()
    expect(Object.keys(summary).sort()).toEqual(
      ['createdAt', 'id', 'lastSeenAt', 'name', 'scope', 'tailnetLogin'].sort()
    )
    expect(JSON.stringify(summary)).not.toContain(token)
  })

  it('toSummary picks fields by name, so a new field cannot leak', () => {
    // The pick plus the spelled-out summary type is the mechanism: a field
    // added to RemoteDevice is absent here until someone names it, rather than
    // riding out on a spread or on an Omit<>.
    const device = store.byToken(pair().token)
    expect(device).not.toBeNull()
    const withExtra = { ...device!, inviteSecret: 'should-not-travel' }
    expect(toSummary(withExtra)).not.toHaveProperty('inviteSecret')
    expect(toSummary(withExtra)).not.toHaveProperty('tokenHash')
  })

  it('records the tailnet login, which is the device telling itself who it is', () => {
    const { code } = store.createPairingCode('read')
    const result = store.redeem(code, 'Pixel', 'owner@example.com')
    expect('error' in result ? null : result.device.tailnetLogin).toBe('owner@example.com')
    expect(store.list()[0].tailnetLogin).toBe('owner@example.com')
  })

  it('bounds the device name', () => {
    const { code } = store.createPairingCode('read')
    const result = store.redeem(code, 'x'.repeat(200), null)
    expect('error' in result ? 0 : result.device.name.length).toBe(64)
  })

  it('falls back to a name when the device sends none', () => {
    const { code } = store.createPairingCode('read')
    const result = store.redeem(code, '   ', null)
    expect('error' in result ? null : result.device.name).toBe('Phone')
  })
})
