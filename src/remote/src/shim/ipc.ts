/**
 * The shim: one object with five methods, and the whole of `window.api` is
 * rebuilt on top of it (spec-kleron-remote §3.3, finding 1).
 *
 * `createIpcClient` in `src/shared/ipc/contract.ts` takes `IpcRendererLike`
 * structurally, and no file under `src/renderer` imports `electron`. So the
 * renderer does not need to know it is on a phone: `invoke` and `send` become
 * `POST /rpc`, `on` and `removeListener` become subscriptions on one
 * `GET /events` stream, and `sendSync` is answered locally.
 *
 * Nothing here decides what a device may reach. Every call is checked by the
 * gateway against `src/shared/remote/allowlist.ts` (D15); a refusal arrives as
 * a rejected promise with the gateway's own message.
 */
import type { IpcRendererLike } from '@shared/ipc/contract'
import type { RemoteRpcResponse } from '@shared/remote/types'
import { REMOTE_SYNC_ANSWERS } from './sync'
import { RemoteEventStream } from './events'
import type { RemoteConnectionStatus } from './types'

export interface RemoteIpcConfig {
  baseUrl: string
  token: string
  onStatus(status: RemoteConnectionStatus): void
  /** Injected in tests; `globalThis.fetch` otherwise. */
  fetch?: typeof fetch
}

/**
 * An `invoke` that the gateway refused, as opposed to one whose handler threw.
 *
 * Both reach the renderer as a rejection, because that is what a renderer
 * expects from `ipcRenderer.invoke`. The flag is for the client's own screens:
 * a refusal means this build asked for something remote cannot do, which is a
 * bug to fix in the client, not a failure to retry.
 */
export class RemoteRefused extends Error {
  readonly remoteRefused = true
  constructor(channel: string, message: string) {
    super(message)
    this.name = 'RemoteRefused'
    this.channel = channel
  }
  readonly channel: string
}

export interface RemoteIpc extends IpcRendererLike {
  /** Open the event stream. Called once the client has credentials. */
  connect(): void
  /** Close it, on sign-out or revoke. */
  disconnect(): void
  /** Live `on()` subscriptions, for tests and the dev status panel. */
  subscriptionCount(): number
}

export function createRemoteIpc(config: RemoteIpcConfig): RemoteIpc {
  const doFetch = config.fetch ?? globalThis.fetch
  const stream = new RemoteEventStream(config)
  /**
   * The wrapper registered for each listener the caller gave us.
   *
   * `on` has to drop an event object in front of the args, and
   * `removeListener` is called with the *caller's* function
   * (`createIpcClient`'s `onIpc` keeps one handler and passes it to both), so
   * the wrapper has to be findable from it or nothing ever unsubscribes — and a
   * renderer that mounts and unmounts panels all day would leak a listener per
   * mount. Keyed per channel, because the same function may be registered on
   * more than one.
   */
  const wrappers = new Map<string, WeakMap<object, (...args: unknown[]) => void>>()

  function wrapperFor(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => void,
    create: boolean
  ): ((...args: unknown[]) => void) | undefined {
    let perChannel = wrappers.get(channel)
    if (!perChannel) {
      if (!create) return undefined
      perChannel = new WeakMap()
      wrappers.set(channel, perChannel)
    }
    const existing = perChannel.get(listener)
    if (existing || !create) return existing
    const wrapper = (...args: unknown[]): void => listener(null, ...args)
    perChannel.set(listener, wrapper)
    return wrapper
  }

  async function rpc(kind: 'invoke' | 'send', channel: string, args: unknown[]): Promise<unknown> {
    const res = await doFetch(`${config.baseUrl}/rpc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.token}`
      },
      body: JSON.stringify({ kind, channel, args })
    })
    // 403 is the allowlist or an argument guard; 401 is an unpaired or revoked
    // device. Neither has a `RemoteRpcResponse` body worth trusting beyond its
    // message, so both are read the same way.
    const body = (await res.json().catch(() => null)) as RemoteRpcResponse | null
    if (res.status === 401) throw new RemoteRefused(channel, 'This device is not paired')
    if (!body) throw new Error(`${channel} failed: HTTP ${res.status}`)
    if (body.ok) return body.result
    if (body.code === 'forbidden') throw new RemoteRefused(channel, body.error ?? 'Refused')
    throw new Error(body.error ?? `${channel} failed`)
  }

  return {
    invoke: (channel, ...args) => rpc('invoke', channel, args),

    send: (channel, ...args) => {
      // `send` is fire-and-forget in Electron too, so there is nothing to
      // return — but a silent drop would hide a channel this build should not
      // be calling, which is the one thing worth knowing here.
      void rpc('send', channel, args).catch((err: unknown) => {
        console.warn('[remote-client] send failed', {
          channel,
          error: err instanceof Error ? err.message : String(err)
        })
      })
    },

    sendSync: (channel, ...args) => {
      if (!(channel in REMOTE_SYNC_ANSWERS)) {
        // A fifth sendSync channel would reach the renderer as `undefined` and
        // break somewhere far away, so it fails here with its own name.
        throw new Error(`${channel} has no remote answer. Add one in shim/sync.ts.`)
      }
      // The one that is really a write: answered locally, then sent for real.
      if (channel === 'diag:reportSync') {
        void rpc('send', 'diag:report', args).catch(() => {
          // Diagnostics about diagnostics. The report is best-effort by
          // definition and reporting its loss would be the same call again.
        })
      }
      return REMOTE_SYNC_ANSWERS[channel as keyof typeof REMOTE_SYNC_ANSWERS]
    },

    // The renderer's wrapper hands `on` a listener that ignores the event
    // object and spreads the rest, so the shim passes a null event through in
    // its place (`createIpcClient`: `(_e, ...args) => callback(...args)`).
    on: (channel, listener) => {
      const wrapper = wrapperFor(channel, listener, true)
      if (wrapper) stream.on(channel, wrapper)
      return undefined
    },

    removeListener: (channel, listener) => {
      const wrapper = wrapperFor(channel, listener as never, false)
      // No wrapper means this listener was never registered on this channel —
      // which Electron also treats as a no-op.
      if (wrapper) stream.off(channel, wrapper)
      return undefined
    },

    connect: () => stream.start(),
    disconnect: () => stream.stop(),
    subscriptionCount: () => stream.subscriptionCount()
  }
}
