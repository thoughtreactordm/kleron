/**
 * Pairing, and where the token lives (spec-kleron-remote §3.2, D11).
 *
 * The token is a bearer token, held by the platform's own secure storage in the
 * app and by `localStorage` in a dev browser. It is never put in a URL, never
 * logged, and never sent anywhere but the gateway it was issued by.
 */
import type { RemotePairResponse } from '@shared/remote/types'
import type { RemoteCredentialStore, RemoteCredentials } from './types'

const STORAGE_KEY = 'kleron.remote.credentials'

/**
 * `localStorage`, for `npm run dev:remote` in desktop Chrome.
 *
 * Not for the shipped app: the Capacitor shell supplies a keystore-backed store
 * instead (R0-7). The warning fires once at boot so a build that forgot to
 * swap it says so in the console rather than quietly keeping a bearer token
 * where any script on the origin can read it.
 */
export function browserCredentialStore(): RemoteCredentialStore {
  console.warn('[remote-client] credentials are in localStorage — development only')
  return {
    read: () => {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
      if (!raw) return Promise.resolve(null)
      try {
        return Promise.resolve(JSON.parse(raw) as RemoteCredentials)
      } catch {
        // Written by an older build, or hand-edited. Treat it as unpaired
        // rather than crashing the boot; the user pairs again.
        return Promise.resolve(null)
      }
    },
    write: (credentials) => {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(credentials))
      return Promise.resolve()
    },
    clear: () => {
      globalThis.localStorage?.removeItem(STORAGE_KEY)
      return Promise.resolve()
    }
  }
}

/** What the QR code on the desktop encodes, and what a typed-in code expands to. */
export interface RemotePairingInput {
  baseUrl: string
  code: string
  deviceName: string
}

/**
 * Redeem a pairing code. On success the credentials are stored and returned.
 *
 * The gateway answers 403 for a wrong, used, expired or locked-out code with a
 * message written for a person, so it is passed through rather than replaced.
 */
export async function pairDevice(
  input: RemotePairingInput,
  store: RemoteCredentialStore,
  doFetch: typeof fetch = globalThis.fetch
): Promise<RemoteCredentials> {
  const baseUrl = input.baseUrl.replace(/\/+$/, '')
  const res = await doFetch(`${baseUrl}/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: input.code, deviceName: input.deviceName })
  })
  const body = (await res.json().catch(() => null)) as
    (RemotePairResponse & { error?: string }) | null
  if (!res.ok || !body || !('token' in body)) {
    throw new Error(body?.error ?? `Pairing failed (HTTP ${res.status})`)
  }
  const credentials: RemoteCredentials = { baseUrl, token: body.token }
  await store.write(credentials)
  return credentials
}
