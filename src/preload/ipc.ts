import { ipcRenderer } from 'electron'
import {
  createIpcClient,
  type IpcInvokeArgs,
  type IpcInvokeChannel,
  type IpcInvokeResult
} from '@shared/ipc/contract'
import { errorMessage } from '@shared/errorStrategy'

/** Typed `ipcRenderer` wrappers every preload domain module calls (WS47-1). */
export const { invokeIpc, sendIpc, sendSyncIpc, onIpc } = createIpcClient(ipcRenderer)

/**
 * `invokeIpc` for the fs:* channels (WS26-4). A rejection reaches the
 * renderer as a plain `Error` carrying main's readable message, without
 * Electron's "Error invoking remote method 'fs:…'" wrapper.
 */
export function invokeFs<C extends IpcInvokeChannel>(
  channel: C,
  ...args: IpcInvokeArgs<C>
): Promise<IpcInvokeResult<C>> {
  return invokeIpc(channel, ...args).catch((err: unknown) => {
    throw new Error(errorMessage(err))
  })
}
