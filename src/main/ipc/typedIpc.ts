import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { createIpcHost, type IpcInvokeChannel, type IpcSendChannel } from '@shared/ipc/contract'

/**
 * `ipcMain.handle` / `ipcMain.on` checked against the typed contract in
 * src/shared/ipc/contract.ts (WS47-1). Every channel the preload bridge uses
 * registers through these, so a handler's args and result can't drift from
 * what `window.api` sends and expects.
 *
 * `ipcMain` is read when a handler registers, not at import: modules imported
 * all over main (e.g. mainDiagnostics) load this one, including under test
 * `electron` mocks that don't provide `ipcMain`.
 */

type InvokeHandler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
type MessageHandler = (event: IpcMainEvent, ...args: unknown[]) => void

/**
 * What main registered, by channel — a side index of the `ipcMain` registration
 * above, so a caller that has no Electron event of its own (the remote gateway,
 * `src/main/remote/`) can reach the same handler the renderer reaches instead of
 * a second copy of its logic. Registration stays single: these maps are written
 * by the same call that registers on `ipcMain`.
 */
const invokeHandlers = new Map<string, InvokeHandler>()
const messageHandlers = new Map<string, MessageHandler>()

export const {
  handleIpc,
  onIpc: onIpcMessage,
  handleSyncIpc
} = createIpcHost<IpcMainInvokeEvent, IpcMainEvent>({
  handle: (channel, listener) => {
    invokeHandlers.set(channel, listener as InvokeHandler)
    ipcMain.handle(channel, listener)
  },
  on: (channel, listener) => {
    messageHandlers.set(channel, listener as MessageHandler)
    ipcMain.on(channel, listener)
  }
})

/**
 * Stands in for the `IpcMainInvokeEvent` a handler would get from a window,
 * for a caller that has none. Reading any property throws rather than handing
 * back `undefined`, because a handler that reaches for `event.sender` would
 * otherwise misbehave silently — it would act on the wrong window, or on none.
 *
 * Every channel reachable from the remote gateway is checked against
 * `src/shared/remote/allowlist.ts`, and none of those handlers uses its event.
 * If one ever does, this throws with the channel named, which is the outcome
 * we want: a loud failure on that one call, not a quiet wrong answer.
 */
function eventlessInvoke(channel: string): IpcMainInvokeEvent {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        throw new Error(
          `${channel} reached a handler that uses its Electron event (.${String(prop)}), ` +
            'so it cannot be called without a window. Remove it from the remote allowlist.'
        )
      }
    }
  ) as IpcMainInvokeEvent
}

/**
 * Call a registered `invoke` handler without a window — how the remote gateway
 * serves `POST /rpc` (spec-kleron-remote §3.3). Rejects when nothing is
 * registered for the channel, which means main hasn't wired it yet.
 *
 * The caller is responsible for authorising the channel first; this performs no
 * check of its own, by design, so there is exactly one place (the allowlist)
 * that decides what a device may reach.
 */
export async function callInvokeHandler(
  channel: IpcInvokeChannel,
  args: unknown[]
): Promise<unknown> {
  const handler = invokeHandlers.get(channel)
  if (!handler) throw new Error(`No main handler registered for ${channel}`)
  return await handler(eventlessInvoke(channel), ...args)
}

/** As {@link callInvokeHandler}, for a fire-and-forget `send` channel. */
export function callMessageHandler(channel: IpcSendChannel, args: unknown[]): void {
  const handler = messageHandlers.get(channel)
  if (!handler) throw new Error(`No main listener registered for ${channel}`)
  handler(eventlessInvoke(channel) as unknown as IpcMainEvent, ...args)
}

/** Whether main has registered a handler for `channel` yet. */
export function hasInvokeHandler(channel: string): boolean {
  return invokeHandlers.has(channel)
}
