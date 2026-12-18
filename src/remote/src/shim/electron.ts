/**
 * What `import ... from 'electron'` resolves to in the remote client build.
 *
 * This is the whole trick, and the reason the client is ~200 lines rather than
 * a second copy of the chat UI: `src/preload/*` is imported **unchanged**, and
 * its `ipcRenderer` is the HTTP/SSE shim. `src/preload/index.ts` then assembles
 * exactly the `window.api` the renderer expects, from the same domain modules,
 * so a channel renamed in `contract.ts` is a typecheck failure here rather than
 * a runtime surprise on a phone (§3.7).
 *
 * `src/remote/vite.config.ts` aliases `electron` to this file. Nothing imports
 * it directly.
 */
import type { IpcRendererLike } from '@shared/ipc/contract'
import { createRemoteIpc, type RemoteIpc } from './ipc'
import type { RemoteConnectionStatus } from './types'

let ipc: RemoteIpc | null = null
let onStatus: (status: RemoteConnectionStatus) => void = () => {}
let onUnpaired: () => void = () => {}

/**
 * Point the shim at a desktop. Called by the client's boot before it imports
 * the preload assembly, so `window.api` is built over a live transport.
 *
 * It is deliberately not a parameter of the module: the preload modules take
 * `ipcRenderer` as a given, which is the compatibility this whole approach
 * rests on, so the configuration has to arrive some other way.
 */
export function configureRemoteIpc(config: {
  baseUrl: string
  token: string
  space: string
}): RemoteIpc {
  ipc = createRemoteIpc({
    ...config,
    onStatus: (status) => onStatus(status),
    onUnpaired: () => onUnpaired()
  })
  return ipc
}

/**
 * Watch the connection. Replaces any previous watcher; the client has one.
 *
 * `unpaired` fires at most once, when the gateway refuses the token outright
 * (revoked, or the desktop's kill switch). It is separate from a status of
 * `offline` because it is the one failure retrying cannot fix.
 */
export function watchRemoteConnection(
  listener: (status: RemoteConnectionStatus) => void,
  unpaired: () => void = () => {}
): void {
  onStatus = listener
  onUnpaired = unpaired
}

/** The live shim, for the client's own screens. Null before `configureRemoteIpc`. */
export function remoteIpc(): RemoteIpc | null {
  return ipc
}

function requireIpc(): RemoteIpc {
  if (!ipc) {
    // Reached only if a preload module is imported before boot configures the
    // transport, which is an import-order bug in the client, not a user state.
    throw new Error('The remote transport is not configured yet (configureRemoteIpc).')
  }
  return ipc
}

/** Stands in for Electron's `ipcRenderer`, for `src/preload/*`. */
export const ipcRenderer = {
  invoke: (channel: string, ...args: unknown[]): Promise<unknown> =>
    requireIpc().invoke(channel, ...args),
  send: (channel: string, ...args: unknown[]): void => requireIpc().send(channel, ...args),
  sendSync: (channel: string, ...args: unknown[]): unknown =>
    requireIpc().sendSync(channel, ...args),
  on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown =>
    requireIpc().on(channel, listener),
  removeListener: (channel: string, listener: (...args: unknown[]) => void): unknown =>
    requireIpc().removeListener(channel, listener)
}

/**
 * The stub has to keep satisfying what the preload asks of `ipcRenderer`, and
 * `IpcRendererLike` is that ask, written down (`contract.ts:1266`). A method
 * dropped or renamed here fails the typecheck rather than the phone.
 */
const _contract: IpcRendererLike = ipcRenderer
void _contract

/**
 * `contextBridge`, which in a browser is just the global assignment the preload
 * already falls back to when context isolation is off.
 */
export const contextBridge = {
  exposeInMainWorld: (key: string, value: unknown): void => {
    ;(globalThis as unknown as Record<string, unknown>)[key] = value
  }
}

/**
 * `webUtils.getPathForFile`, which has no meaning on a phone: there is no
 * desktop filesystem behind a dropped file, and `fs:` is denied anyway (D15).
 * The renderer treats `''` as "no backing file", which is exactly the case.
 */
export const webUtils = {
  getPathForFile: (): string => ''
}

/**
 * `shell.openExternal`, which the preload re-exports but nothing on the mobile
 * shell calls today.
 *
 * It opens the link in a new tab rather than throwing: on a phone that is what
 * "open this externally" means, and the alternative — a dead link in a chat
 * message — is worse than a tab. `noopener` because the opened page must not
 * reach back into a window holding a paired token.
 */
export const shell = {
  openExternal: (url: string): Promise<void> => {
    globalThis.open?.(url, '_blank', 'noopener')
    return Promise.resolve()
  }
}
