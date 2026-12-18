/**
 * Boot order for the remote client (spec-kleron-remote §3.3).
 *
 * The order is the interesting part. `src/preload/index.ts` reads two values
 * over `sendSync` at module scope and calls `contextBridge.exposeInMainWorld`
 * as a side effect of being imported, so the transport has to exist *before*
 * that import runs. Hence the dynamic import: a static one would be hoisted
 * above `configureRemoteIpc` and every preload domain would throw at startup.
 */
import type { KleronApi } from '../../preload'
import { configureRemoteIpc, watchRemoteConnection } from './shim/electron'
import { fetchRemoteSession, type RemoteIpc } from './shim/ipc'
import type { RemoteSessionInfo, RemoteSpaceInfo } from '@shared/remote/types'
import type { RemoteConnectionStatus, RemoteCredentials } from './shim/types'

export interface RemoteBootResult {
  api: KleronApi
  ipc: RemoteIpc
  /** What the desktop said at boot, including the spaces it has open (§3.8). */
  session: RemoteSessionInfo
  /** The space this bridge addresses. Every `/rpc` call names it. */
  space: string
}

/**
 * Which space to address, given the one this device was last switched to.
 *
 * The saved space (R1-6), but only while it is still open on the desktop: a
 * saved space that has since been closed would make every call a 403 and leave
 * the person no way back. Otherwise the desktop's visible space — the one they
 * are looking at, and on a one-space desktop the only answer. Exported for its
 * own tests: the smoke run covers the happy path, not the fallbacks.
 */
export function chooseSpace(
  saved: string | undefined,
  spaces: RemoteSpaceInfo[]
): RemoteSpaceInfo | null {
  return (
    spaces.find((entry) => entry.id === saved) ??
    spaces.find((entry) => entry.visible) ??
    spaces[0] ??
    null
  )
}

/**
 * Build `window.api` over a live transport and open the event stream.
 *
 * Returns the same object the renderer will read off `window`, so a caller can
 * use it without going through the global.
 */
export async function bootRemoteBridge(
  credentials: RemoteCredentials,
  onStatus: (status: RemoteConnectionStatus) => void,
  onUnpaired: () => void = () => {}
): Promise<RemoteBootResult> {
  watchRemoteConnection(onStatus, onUnpaired)

  // `/session` is the one route that names no space, so it is where a client
  // holding only a token finds one (§3.8).
  const session = await fetchRemoteSession(credentials.baseUrl, credentials.token)
  const space = chooseSpace(credentials.space, session.spaces)
  if (!space) {
    // The desktop is running with no space open — every `/rpc` call would be
    // refused, so the client says so once rather than per request.
    throw new Error('No space is open on the desktop. Open one there, then try again.')
  }
  const ipc = configureRemoteIpc({ ...credentials, space: space.id })

  // Imported for its side effect: it assembles `window.api` from the same
  // domain modules the desktop preload uses, unchanged. Nothing is re-exported
  // and nothing is reimplemented — that is the whole point (§3.7).
  await import('../../preload')

  const api = (globalThis as unknown as { api?: KleronApi }).api
  if (!api) {
    // The preload's fallback branch assigns the global when context isolation
    // is off, which is what the stubbed `contextBridge` does. If it is missing,
    // the build's `process.contextIsolated` define is wrong.
    throw new Error('window.api was not assembled. Check the contextIsolated define.')
  }

  ipc.connect()
  return { api, ipc, session, space: space.id }
}
