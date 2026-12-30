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
import { RemoteEventStream, RemoteUnpaired } from './events'
import type { RemoteSessionInfo } from '@shared/remote/types'
import type { RemoteConnectionStatus } from './types'

/**
 * A transcript row the desktop owns, answered here instead of sent.
 *
 * Since R1-10 main writes a streamed turn's reply itself, from the turn journal
 * it already keeps, and `chat:addMessage` refuses `role !== 'user'` from a
 * device on purpose: an `agent` or `system` row from a phone is a forged
 * transcript entry, and a transcript is replayed into a later turn's context.
 * The phone runs the desk's own chat store, though, so it asks anyway at the
 * end of every turn — and letting that refusal through would be a "Failed to
 * save chat" toast per reply, about a row that *was* written, by main.
 *
 * So the ask is answered locally with the row the renderer handed over. Nothing
 * is dropped: the desktop's copy is the one that persists, and it is the one
 * the phone reads back on its next hydrate.
 */
function deskOwnedRow(args: unknown[]): unknown | undefined {
  const payload = args[0] as { conversationId?: unknown; input?: Record<string, unknown> } | null
  const input = payload?.input
  if (!input || input.role === 'user') return undefined
  return {
    ...input,
    conversationId: payload?.conversationId,
    displayContent: input.displayContent ?? null,
    terminalId: input.terminalId ?? null,
    agentLabel: input.agentLabel ?? null,
    agentIcon: input.agentIcon ?? null,
    parts: input.parts ?? []
  }
}

export interface RemoteIpcConfig {
  baseUrl: string
  token: string
  /**
   * The space every request is addressed to (§3.8). The desktop refuses a
   * request that names none, so the client picks one from `/session` before it
   * builds the bridge.
   *
   * Empty only while the desktop has no space open at all (R1-9): the three
   * channels that are *about* spaces are answered without one, which is how a
   * phone wakes a space from a desktop sitting on the Hub. Nothing else works
   * until it has.
   */
  space: string
  onStatus(status: RemoteConnectionStatus): void
  /** Called once if the gateway says this device is no longer paired. */
  onUnpaired?(): void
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
  /**
   * What this device is paired to, from the gateway's own `/session` route.
   *
   * Not an IPC channel: the desktop has no notion of "the device asking", so
   * there is nothing in the contract to carry it. The scope is the part the
   * client acts on — pairing hands out `read`, and a read device's Do it and
   * Dismiss buttons would be 403s with a toast each.
   */
  session(): Promise<RemoteSessionInfo>
  /** Open the event stream. Called once the client has credentials. */
  connect(): void
  /** Close it, on sign-out or revoke. */
  disconnect(): void
  /** Live `on()` subscriptions, for tests and the dev status panel. */
  subscriptionCount(): number
}

/**
 * Read `/session` without a bridge.
 *
 * The bootstrap, and the one route that names no space: every `/rpc` call must
 * address a space (§3.8), so a client holding only a token has nowhere to start
 * until it has read which spaces are open. `createRemoteIpc().session()` is
 * this same call, for a client that already has a bridge.
 */
export async function fetchRemoteSession(
  baseUrl: string,
  token: string,
  doFetch: typeof fetch = globalThis.fetch
): Promise<RemoteSessionInfo> {
  const res = await doFetch(`${baseUrl}/session`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  // A revoked device, or the desktop's kill switch. It is the one failure
  // retrying cannot fix, so it is thrown apart from the rest: the client clears
  // its token and goes back to pairing, exactly as the event stream does on a
  // 401 (review). Everything else is "could not reach it just now".
  if (res.status === 401) throw new RemoteUnpaired()
  if (!res.ok) throw new Error(`Could not read the desktop's details: HTTP ${res.status}`)
  return (await res.json()) as RemoteSessionInfo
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
        Authorization: `Bearer ${config.token}`,
        // Omitted rather than sent empty when there is no space to name: the
        // gateway reads the header's absence, and a blank one would only read
        // as a client that forgot it.
        ...(config.space ? { 'X-Kleron-Space': config.space } : {})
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
    session: () => fetchRemoteSession(config.baseUrl, config.token, doFetch),

    invoke: (channel, ...args) => {
      // Setting a *fresh* session's mode to the one main has already pinned for
      // this device is a no-op the gateway would refuse (`setPermissionMode` is
      // deliberately off the allowlist — D15, review B1). The renderer calls it
      // on every cold send, so letting the refusal through meant a toast per
      // send saying the mode could not be changed, about a change that was
      // never needed. Any *other* mode is a real request to raise this chat's
      // permissions from a phone, and that still goes to the gateway, which
      // still says no.
      if (channel === 'claudeStream:setPermissionMode' && args[1] === 'default') {
        return Promise.resolve(undefined)
      }
      // The streamed reply, a compaction divider, a permission echo: rows main
      // writes and the gateway refuses from here (see `deskOwnedRow`). The
      // person's own message is `role: 'user'` and still goes to the wire.
      if (channel === 'chat:addMessage') {
        const own = deskOwnedRow(args)
        if (own) return Promise.resolve(own)
      }
      // The divider's own count. `appendCompactionDivider` writes the `system`
      // row first and returns if that write fails, so before the line above it
      // never got here; now it does. `chat:recordCompaction` is denied — it is
      // `compaction_count + 1` rather than a recount, so a phone that watched
      // the desk compact would double the badge — and it is read through
      // `if (count != null)`, which is exactly what a device has to say.
      if (channel === 'chat:recordCompaction') return Promise.resolve(null)
      // A late part update — a background tool result landing after turn end —
      // targets a row main wrote and whose text main already holds.
      // `chat:updateMessage` is not on the allowlist at all, so this would be a
      // refusal per late result; `true` is what the handler answers with.
      if (channel === 'chat:updateMessage') return Promise.resolve(true)
      // Where a stopped reply ends in the agent's session. Main saves that with the row it writes,
      // and the channel is not on the allowlist, so asking would be a toast per Stop.
      if (channel === 'chat:setRewindPoint') return Promise.resolve(undefined)
      // Desktop housekeeping triggered by `writeMessage` → `loadConversations()`
      // when a space has more than 50 chats: pruning is destructive and denied
      // remotely, so letting the 403 surface aborts the send with a save toast.
      if (channel === 'chat:pruneConversations') return Promise.resolve(0)
      // Subagent runs are persisted by the desktop renderer; letting the phone's
      // mirror call hit the gateway produces a 403 toast during subagent turns.
      if (channel === 'chat:upsertSubagentRun') return Promise.resolve(undefined)
      // Conversation bookkeeping no device writes: the composer pick it resolved
      // on open, and the session ids and sync watermark it saw a turn record.
      // `argGuards['chat:updateConversation']` drops both fields whatever the
      // scope — `sessionIds` because a device that could write them could
      // launder a resume id past `claudeStream:start` — so the patch reaches the
      // handler empty and `updateConversation` returns early. Sending it was a
      // refusal or a no-op round trip, and on a read device a toast per chat
      // opened. A patch carrying anything else still goes to the gateway.
      if (channel === 'chat:updateConversation') {
        const input = (args[0] as { input?: Record<string, unknown> } | null)?.input
        const keys = input ? Object.keys(input) : []
        if (keys.length === 1 && (keys[0] === 'composerSelection' || keys[0] === 'sessionIds')) {
          return Promise.resolve(undefined)
        }
      }
      // `watch(availableAgents)` persists the desktop's sticky composer pick,
      // and `setPermissionModeFor` writes sticky `chat.permissionMode` on
      // non-escalating modes (`default`/`plan`); neither should mutate desktop
      // settings or pop a toast from the phone. Any escalation (`auto`) or
      // other setting key still goes to the gateway and is refused.
      if (
        channel === 'settings:set' &&
        (args[0] === 'chat.lastComposerSelection' ||
          (args[0] === 'chat.permissionMode' && (args[1] === 'default' || args[1] === 'plan')))
      ) {
        return Promise.resolve(undefined)
      }
      return rpc('invoke', channel, args)
    },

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

    sendSync: (channel) => {
      if (!(channel in REMOTE_SYNC_ANSWERS)) {
        // A fifth sendSync channel would reach the renderer as `undefined` and
        // break somewhere far away, so it fails here with its own name.
        throw new Error(`${channel} has no remote answer. Add one in shim/sync.ts.`)
      }
      // Every one of the four is answered here and nothing goes to the wire;
      // `shim/sync.ts` carries the reason per channel.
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
