/**
 * Paired remote devices and the pairing codes that create them
 * (spec-kleron-remote §3.2, D11).
 *
 * Stored in `userData/remote/devices.json`. Only the SHA-256 of each device's
 * bearer token is kept, so the file is not a secret and needs no
 * `SecretsService`: a reader learns which devices exist, not how to be one.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { app } from 'electron'
import type {
  RemoteDevice,
  RemoteDeviceSummary,
  RemotePairingCode,
  RemoteScope
} from '@shared/remote/types'

/** How long a pairing code stays usable (§3.2). */
const PAIRING_TTL_MS = 2 * 60 * 1000
/** Wrong codes allowed before pairing is locked, and for how long. */
const PAIRING_MAX_FAILURES = 5
const PAIRING_LOCKOUT_MS = 5 * 60 * 1000
/** Digits in a pairing code: short enough to type on a phone without a QR. */
export const PAIRING_CODE_DIGITS = 6

/**
 * A pairing code as typed: digits only, so `123 456` and `123-456` redeem the
 * same as `123456`. Anything that isn't exactly six digits is just a wrong code.
 */
export function normalisePairingCode(input: string): string {
  return input.replace(/[\s-]/g, '')
}

function devicesPath(): string {
  return join(app.getPath('userData'), 'remote', 'devices.json')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Compare two hex digests without leaking where they first differ. */
function hashesEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'))
}

export function toSummary(device: RemoteDevice): RemoteDeviceSummary {
  // Built by picking fields rather than by rest-spreading the hash away, so a
  // field added to RemoteDevice has to be named here before it can reach a
  // device list — the compiler asks, instead of it leaking by default.
  return {
    id: device.id,
    name: device.name,
    scope: device.scope,
    createdAt: device.createdAt,
    lastSeenAt: device.lastSeenAt,
    tailnetLogin: device.tailnetLogin
  }
}

/**
 * The paired devices and the pending pairing code. Held in memory and flushed
 * to disk on every change, which is cheap: there are a handful of devices, and
 * losing one to a crash would mean a phone silently unpairing.
 */
export class RemoteDeviceStore {
  private devices: RemoteDevice[] = []
  private pending: RemotePairingCode | null = null
  private failures = 0
  private lockedUntil = 0

  constructor(private readonly path: string = devicesPath()) {
    this.load()
  }

  private load(): void {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, 'utf-8'))
      if (Array.isArray(parsed)) this.devices = parsed as RemoteDevice[]
    } catch {
      // No file yet (first run) or unreadable: start empty. A device simply
      // has to pair again, and the next save rewrites the file.
    }
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true })
    // 0o600: the hashes aren't secrets, but the device list is nobody's business.
    writeFileSync(this.path, JSON.stringify(this.devices, null, 2), { mode: 0o600 })
  }

  list(): RemoteDeviceSummary[] {
    return this.devices.map(toSummary)
  }

  /**
   * Open a pairing window. Replaces any code already pending, so the QR on
   * screen is always the only one that works.
   *
   * Six digits, not 128 bits (§3.2, amended): the code is typed on a phone when
   * the QR isn't scanned. That is safe because guessing is capped rather than
   * the space being large — the code works once, lives two minutes, and five
   * wrong attempts close the window outright (see `redeem`), so a tailnet peer
   * gets five guesses in a million per code the owner opens.
   */
  createPairingCode(scope: RemoteScope): RemotePairingCode {
    const previous = this.pending?.code
    let code: string
    do {
      code = String(randomInt(0, 10 ** PAIRING_CODE_DIGITS)).padStart(PAIRING_CODE_DIGITS, '0')
    } while (code === previous) // a replaced code must stop working
    this.pending = { code, scope, expiresAt: Date.now() + PAIRING_TTL_MS }
    // Opening a code IS the fresh authorisation: only the owner at the desk can
    // do it. Carrying a lockout across it would hand any tailnet peer a jam —
    // five junk guesses close the window for five minutes, longer than a code
    // lives, so every code the owner opened next would be refused before it
    // expired. Carrying a part-spent counter is the same jam in miniature: four
    // misses would leave the next code one guess from closing.
    this.failures = 0
    this.lockedUntil = 0
    return this.pending
  }

  cancelPairing(): void {
    this.pending = null
  }

  pairingPending(): boolean {
    return this.pending !== null && this.pending.expiresAt > Date.now()
  }

  /**
   * Redeem a pairing code. Returns the new device and its bearer token, which
   * is the only time the token exists outside the phone.
   *
   * Wrong codes are counted and lock pairing for a few minutes, so a device on
   * the tailnet can't walk the code space while a window is open.
   */
  redeem(
    code: string,
    deviceName: string,
    tailnetLogin: string | null
  ): { device: RemoteDevice; token: string } | { error: string } {
    const now = Date.now()
    if (now < this.lockedUntil) {
      return { error: 'Too many failed attempts. Try again in a few minutes.' }
    }
    const pending = this.pending
    if (!pending || pending.expiresAt <= now) {
      return { error: 'No pairing is open. Start pairing on the desktop and scan again.' }
    }
    // Constant-time: the code is the secret here.
    if (!hashesEqual(hashToken(normalisePairingCode(code)), hashToken(pending.code))) {
      this.failures += 1
      if (this.failures >= PAIRING_MAX_FAILURES) {
        // Closing the window, not just pausing it, is what makes a six-digit
        // code safe: the owner has to start pairing again, and the lockout
        // outlasts the code, so a peer gets no second window to guess into.
        // `createPairingCode` is what clears both counters, so the guesses
        // never carry over to a code the owner opens afterwards.
        this.failures = 0
        this.lockedUntil = now + PAIRING_LOCKOUT_MS
        this.pending = null
      }
      return { error: 'That pairing code is not valid.' }
    }

    // Single use: consume it before anything can fail below.
    this.pending = null
    this.failures = 0

    const token = randomBytes(32).toString('hex') // 256 bits (§3.2)
    const device: RemoteDevice = {
      id: randomBytes(8).toString('hex'),
      name: deviceName.slice(0, 64).trim() || 'Phone',
      scope: pending.scope,
      tokenHash: hashToken(token),
      createdAt: now,
      lastSeenAt: null,
      tailnetLogin
    }
    this.devices.push(device)
    this.save()
    return { device, token }
  }

  /** The device a bearer token belongs to, or null. Does not touch lastSeen. */
  byToken(token: string): RemoteDevice | null {
    const hash = hashToken(token)
    return this.devices.find((d) => hashesEqual(d.tokenHash, hash)) ?? null
  }

  /** Record that a device just made a request. Throttled to one write a minute. */
  touch(id: string): void {
    const device = this.devices.find((d) => d.id === id)
    if (!device) return
    const now = Date.now()
    if (device.lastSeenAt && now - device.lastSeenAt < 60_000) {
      device.lastSeenAt = now
      return
    }
    device.lastSeenAt = now
    this.save()
  }

  /** Revoke one device. Its streams are closed by the gateway, not here. */
  revoke(id: string): boolean {
    const before = this.devices.length
    this.devices = this.devices.filter((d) => d.id !== id)
    if (this.devices.length === before) return false
    this.save()
    return true
  }

  revokeAll(): void {
    this.devices = []
    this.pending = null
    this.save()
  }
}
