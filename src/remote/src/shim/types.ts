/**
 * What the shim needs from its host, and what it tells the host back
 * (spec-kleron-remote §3.3).
 *
 * Kept apart from the shim itself so the Capacitor shell can supply secure
 * storage and the browser dev build can supply `localStorage` without either
 * reaching into the transport.
 */

/** Where the token lives. `localStorage` in dev; the Android keystore in the app (D11). */
export interface RemoteCredentialStore {
  read(): Promise<RemoteCredentials | null>
  write(credentials: RemoteCredentials): Promise<void>
  clear(): Promise<void>
}

export interface RemoteCredentials {
  /** The gateway's origin, e.g. `https://desktop.tail1234.ts.net`. */
  baseUrl: string
  /** The bearer token handed out at pairing. Never logged, never in a URL. */
  token: string
  /**
   * The space this client addresses (§3.8, R1-6). Absent until it has booted
   * once: a freshly paired device has no way of knowing which spaces exist, so
   * it starts on the desktop's visible one and remembers what it is switched to.
   */
  space?: string
}

/**
 * Whether the phone can currently reach the desktop.
 *
 * `connecting` covers the first attempt and every retry alike: a phone coming
 * out of doze looks the same as one that has never connected, and showing two
 * different things for it would be a distinction without a user.
 */
export type RemoteConnectionState = 'offline' | 'connecting' | 'live'

export interface RemoteConnectionStatus {
  state: RemoteConnectionState
  /** Why the last attempt failed, for the banner. Null while things are fine. */
  error: string | null
  /** Frames the last resume replayed — shown in dev, useful in a bug report. */
  replayed: number
}
