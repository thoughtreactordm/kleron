// familiar/connectors/hub.ts — the one ConnectorHub (spec-familiar-connectors
// C3, C4, C8, §3.2). It owns the live adapter and the pairing, follows
// `familiar.connector.enabled` and `.provider` with FamiliarHost, renders
// notices into OutboundMessages and drops every inbound event that isn't the
// paired owner in the paired channel. Electron-free, so it tests with a fake
// adapter.

import { hostname } from 'os'
import type {
  Approval,
  ApprovalVia,
  ConnectorPairCode,
  FamiliarConnectorStatus,
  FamiliarNotice
} from '../../../shared/familiar/types'
import type { FamiliarStore } from '../store'
import type { ConnectorWebhookTable } from './connectorTables'
import {
  ConnectorPairing,
  isTestAction,
  testAnswer,
  testMessage,
  type PairingPlatform
} from './pairing'
import {
  approvalOutcome,
  clock,
  escapeText,
  fit,
  joinRendered,
  renderNotice,
  type RenderedNotice
} from './render'
import {
  appName,
  type ChatConnector,
  type ConnectorAdapterContext,
  type ConnectorBinding,
  type ConnectorConfig,
  type ConnectorProvider,
  type ConnectorRef,
  type ConnectorSpeaker,
  type ConnectorStatus,
  type InboundEvent,
  type MessageRef,
  type OutboundMessage,
  type RequestNote
} from './types'

export interface ConnectorHubDeps {
  store: Pick<
    FamiliarStore,
    | 'getConnectorBinding'
    | 'saveConnectorBinding'
    | 'deleteConnectorBinding'
    | 'latestConnectorRef'
    | 'listConnectorRefs'
    | 'listApprovals'
    | 'countRuns'
    | 'getConnectorCursor'
    | 'setConnectorCursor'
    | 'clearConnectorCursors'
    | 'addConnectorRef'
    | 'addDelivery'
    | 'getApproval'
    | 'getRun'
    | 'getCard'
    | 'getBrief'
  > &
    // Each Familiar's webhook (U30): only squad.db keeps them.
    Partial<ConnectorWebhookTable>
  settings: () => ConnectorConfig
  /** A provider's adapter, or null when Kleron has none for it yet. */
  createAdapter: (provider: ConnectorProvider, ctx: ConnectorAdapterContext) => ChatConnector | null
  /** A provider's side of pairing (§3.5), from its saved token; null without one. */
  platform?: (provider: ConnectorProvider) => PairingPlatform | null
  /** Familiar's name, for the test message. */
  name?: () => string
  /**
   * The Familiars that post as themselves (spec-familiar-squad U30): their
   * webhooks are made on pairing and on each fresh session, and the test
   * message has each say hello.
   */
  speakers?: () => ConnectorSpeaker[]
  /**
   * Connected and paired: after a fresh session caught up, or a new pairing.
   * The squad posts what waited on you meanwhile (U31).
   */
  onLive?: () => void
  /** This machine's name, for the pairing reply. Defaults to the OS hostname. */
  host?: () => string
  /** The pairing changed: Settings reads it again. */
  changed?: () => void
  /**
   * An inbound event that passed the owner check (C8), other than `/pair` and
   * the test message's buttons, which the hub answers itself.
   */
  inbound?: (event: InboundEvent, binding: ConnectorBinding) => void | Promise<void>
  /** How long a target's notices wait to be joined; 0 sends each at once. Defaults to COALESCE_MS. */
  coalesceMs?: number
  now?: () => number
}

/** How long notices for one target wait to be joined into one message (§3.2). */
export const COALESCE_MS = 3000

/** Notices waiting to go to one target as one message. */
interface Pending {
  timer: ReturnType<typeof setTimeout> | null
  parts: {
    rendered: RenderedNotice
    done: (ref: MessageRef | null) => void
    fail: (err: unknown) => void
  }[]
}

/**
 * C8: the paired owner, in the paired channel. Unpaired, only a `pair` command
 * gets through (its code is checked by whoever handles it).
 */
export function acceptsInbound(binding: ConnectorBinding | null, event: InboundEvent): boolean {
  if (!binding) return event.kind === 'command' && event.name === 'pair'
  const channelId = event.kind === 'action' ? event.ref.channelId : event.channelId
  return event.userId === binding.ownerUserId && channelId === binding.channelId
}

export class ConnectorHub {
  private adapter: ChatConnector | null = null
  /** Why the wanted adapter isn't running; cleared when the wanted provider changes. */
  private failure: { provider: ConnectorProvider; message: string } | null = null
  /** Starts and stops run one at a time, in order. */
  private queue: Promise<void> = Promise.resolve()
  private disposed = false
  private readonly pairing: ConnectorPairing
  /** Coalescing buffers, by target: a request's card id, or `''` for the main channel. */
  private readonly pending = new Map<string, Pending>()
  private sending: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: ConnectorHubDeps) {
    this.pairing = new ConnectorPairing({
      store: deps.store,
      platform: (provider) => deps.platform?.(provider) ?? null,
      host: deps.host ?? hostname,
      changed: () => deps.changed?.()
    })
  }

  /**
   * Start, stop or swap the adapter to match the settings. Safe to call on
   * every settings change: a running adapter for the wanted provider is left
   * alone, and one that failed to start waits for `restart()`.
   */
  sync(): Promise<void> {
    return this.enqueue(async () => {
      const config = this.deps.settings()
      const want = config.enabled && !this.disposed ? config.provider : null
      if (this.failure && this.failure.provider !== want) this.failure = null
      if (this.adapter && this.adapter.provider === want) return
      await this.stopAdapter()
      if (!want || this.failure) return
      await this.startAdapter(want)
    })
  }

  /** Stop the adapter and start it again, after a token edit or a failed start. */
  restart(): Promise<void> {
    return this.enqueue(async () => {
      this.failure = null
      await this.stopAdapter()
    }).then(() => this.sync())
  }

  status(): ConnectorStatus {
    if (this.adapter) return this.adapter.status()
    if (this.failure) return { state: 'error', message: this.failure.message }
    return { state: 'off' }
  }

  /**
   * Send a notice, if it's a connector notice, its event's switch is on, and
   * the adapter is connected and paired. Notices for one target within
   * `coalesceMs` go as one message; one with buttons always goes alone.
   * Resolves to what was sent, or null.
   */
  async deliver(notice: FamiliarNotice): Promise<MessageRef | null> {
    const event = notice.connector
    const adapter = this.adapter
    if (!event || !adapter || this.disposed) return null
    const config = this.deps.settings()
    if (!config.enabled || !config.events[event]) return null
    if (adapter.status().state !== 'connected') return null
    if (!this.deps.store.getConnectorBinding(adapter.provider)) return null
    const rendered = renderNotice(notice, event, { ...this.renderContext(), config })
    const target = rendered.message.threadKey ?? ''
    const wait = this.deps.coalesceMs ?? COALESCE_MS
    if (rendered.message.actions?.length || wait <= 0) {
      // Keep the order: what was waiting for this target goes first.
      this.flush(target)
      return this.send([rendered])
    }
    return new Promise((done, fail) => {
      let pending = this.pending.get(target)
      if (!pending) {
        pending = { timer: null, parts: [] }
        this.pending.set(target, pending)
        pending.timer = setTimeout(() => this.flush(target), wait)
      }
      pending.parts.push({ rendered, done, fail })
    })
  }

  /** Send a target's waiting notices now, as one message. */
  private flush(target: string): void {
    const pending = this.pending.get(target)
    if (!pending) return
    this.pending.delete(target)
    if (pending.timer) clearTimeout(pending.timer)
    this.send(pending.parts.map((p) => p.rendered)).then(
      (ref) => pending.parts.forEach((p) => p.done(ref)),
      (err) => pending.parts.forEach((p) => p.fail(err))
    )
  }

  /**
   * Send rendered notices as one message and record it: the request's thread
   * in the thread map, and each approval's row and delivery (§3.2).
   */
  private send(parts: RenderedNotice[]): Promise<MessageRef | null> {
    return this.inOrder(() => this.sendNow(parts))
  }

  /**
   * Answer the owner in the chat (an inbound refusal or error, §3.2): at once,
   * not coalesced, in the request's thread when `threadKey` is a request.
   * Resolves to what was sent, or null when the adapter isn't connected.
   */
  post(msg: OutboundMessage): Promise<MessageRef | null> {
    return this.inOrder(async () => {
      const adapter = this.adapter
      if (!adapter || this.disposed || adapter.status().state !== 'connected') return null
      const ref = await adapter.send(fit(msg))
      if (msg.threadKey && ref.threadId && !this.disposed) {
        // A deleted thread was started again: later replies in it still find the request.
        this.deps.store.addConnectorRef({
          provider: ref.provider,
          kind: 'request',
          itemId: msg.threadKey,
          channelId: ref.channelId,
          messageId: ref.messageId,
          threadId: ref.threadId,
          createdAt: (this.deps.now ?? Date.now)()
        })
      }
      return ref
    })
  }

  /** One send at a time: a request's first message must open its thread before the next looks for it. */
  private inOrder(work: () => Promise<MessageRef | null>): Promise<MessageRef | null> {
    const sent = this.sending.then(work)
    this.sending = sent.catch(() => {
      // the failure reaches this send's own caller; the chain only keeps the order
    })
    return sent
  }

  private async sendNow(parts: RenderedNotice[]): Promise<MessageRef | null> {
    const adapter = this.adapter
    if (!adapter || this.disposed || adapter.status().state !== 'connected') return null
    const { store } = this.deps
    const now = this.deps.now ?? Date.now
    const approvals = parts.flatMap((p) => (p.approvalId ? [p.approvalId] : []))
    let ref: MessageRef
    try {
      ref = await adapter.send(joinRendered(parts))
    } catch (err) {
      for (const id of approvals) {
        store.addDelivery(id, { channel: 'connector', at: now(), ok: false, error: errorText(err) })
      }
      throw err
    }
    if (this.disposed) return ref
    const at = now()
    const seen = new Set<string>()
    for (const r of parts.flatMap((p) => p.refs)) {
      const key = `${r.kind}:${r.itemId}`
      if (seen.has(key)) continue
      seen.add(key)
      store.addConnectorRef({
        provider: ref.provider,
        kind: r.kind,
        itemId: r.itemId,
        channelId: ref.channelId,
        messageId: ref.messageId,
        threadId: ref.threadId ?? null,
        createdAt: at
      })
    }
    for (const id of approvals) store.addDelivery(id, { channel: 'connector', at, ok: true })
    return ref
  }

  // ── Desktop reflection (C12, §3.2, §3.4) ────────────────────────────────────

  /**
   * An approval was decided, from anywhere, or expired: edit every message
   * sent for it to say so, without buttons. Queued behind any send in flight,
   * so a message still going out is found and edited too. Never rejects.
   */
  approvalDecided(approval: Approval, via?: ApprovalVia): Promise<void> {
    if (approval.status === 'pending') return Promise.resolve()
    return this.inOrder(async () => {
      const adapter = this.connected()
      if (!adapter) return null
      const refs = this.deps.store.listConnectorRefs(adapter.provider, 'approval', approval.id)
      if (!refs.length) return null
      const at = clock(approval.decidedAt ?? this.now())
      const where = via === 'connector' ? `from ${appName(adapter.provider)}` : 'in Kleron'
      const line =
        approval.status === 'expired'
          ? `Expired, ${at}.`
          : `${approval.status === 'approved' ? 'Approved' : 'Denied'} ${where}, ${at}.`
      const msg = approvalOutcome(approval, line, this.renderContext())
      for (const ref of refs) await this.edit(adapter, ref, msg)
      return null
    }).then(
      () => {},
      (err) => console.warn('[familiar] connector approval edit failed:', errorText(err))
    )
  }

  /**
   * A one-line note in a request's thread for what happened to it in Kleron
   * (you answered it there, or it was withdrawn). Only into a thread the
   * request already has: a note never opens one. At `counts` detail it
   * carries no words from the desktop.
   */
  async noteRequest(requestId: string, note: RequestNote): Promise<MessageRef | null> {
    const adapter = this.connected()
    if (!adapter) return null
    if (!this.deps.store.latestConnectorRef(adapter.provider, 'request', requestId)?.threadId) {
      return null
    }
    const counts = this.deps.settings().detail === 'counts'
    const line =
      note.kind === 'replied'
        ? counts
          ? 'You replied in Kleron.'
          : `You replied in Kleron: ${note.text}`
        : counts
          ? 'Withdrawn in Kleron.'
          : `Withdrawn in Kleron: ${note.headline}`
    return this.post({ threadKey: requestId, title: escapeText(line), lines: [] })
  }

  /**
   * After a fresh session's catch-up (§3.4, §7): clicks made while Kleron was
   * away were lost, so each approval still pending whose newest message went
   * out before now is sent again with fresh buttons, and the old message is
   * edited to point at the new one.
   */
  private async repost(provider: ConnectorProvider): Promise<void> {
    const since = this.now()
    const { store } = this.deps
    const pending = store.listApprovals({ status: 'pending' })
    for (const approval of pending) {
      if (this.disposed || this.adapter?.provider !== provider) return
      const last = store.latestConnectorRef(provider, 'approval', approval.id)
      if (!last || last.createdAt >= since) continue
      const ref = await this.deliver({
        kind: 'approval',
        title: `${this.name()} needs your approval`,
        body: approval.summary,
        itemId: `approval:${approval.id}`,
        connector: 'approval',
        waiting: { approvals: pending.length, parked: store.countRuns('parked') }
      })
      const adapter = this.connected()
      if (!ref || !adapter) continue
      const moved = approvalOutcome(
        approval,
        'Sent again below with fresh buttons.',
        this.renderContext()
      )
      await this.inOrder(() => this.edit(adapter, last, moved).then(() => null))
    }
  }

  /** Edit a message in the thread map; a deleted one only logs. */
  private async edit(
    adapter: ChatConnector,
    ref: ConnectorRef,
    msg: OutboundMessage
  ): Promise<void> {
    const { provider, channelId, messageId, threadId } = ref
    try {
      await adapter.edit({ provider, channelId, messageId, ...(threadId && { threadId }) }, msg)
    } catch (err) {
      console.warn(`[familiar] connector edit of ${ref.messageId} failed:`, errorText(err))
    }
  }

  /** The adapter, when it's connected and paired; null otherwise. */
  private connected(): ChatConnector | null {
    const adapter = this.adapter
    if (!adapter || this.disposed || adapter.status().state !== 'connected') return null
    return this.deps.store.getConnectorBinding(adapter.provider) ? adapter : null
  }

  private renderContext(): Parameters<typeof renderNotice>[2] {
    return { store: this.deps.store, config: this.deps.settings(), name: this.name() }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  // ── Pairing and Settings (§3.5, §5) ─────────────────────────────────────────

  /** What Settings → Familiar → Chat app shows: the connection, the bot and the pairing. */
  async overview(): Promise<FamiliarConnectorStatus> {
    const { provider } = this.deps.settings()
    const binding = this.deps.store.getConnectorBinding(provider)
    let bot: FamiliarConnectorStatus['bot'] = null
    let tokenError: string | undefined
    try {
      const identity = await this.pairing.identity(provider)
      if (identity) bot = { name: identity.name, inviteUrl: identity.inviteUrl }
    } catch (err) {
      // surfaced: returned to Settings as tokenError
      tokenError = errorText(err)
    }
    return {
      provider,
      ...this.status(),
      bot,
      ...(tokenError && { tokenError }),
      paired: binding && {
        ...(binding.guildId && { guildId: binding.guildId }),
        channelId: binding.channelId,
        pairedAt: binding.pairedAt
      },
      pending: this.pairing.pending(provider)
    }
  }

  /** Register `/pair` and mint a code. Throws why it can't, for Settings to show. */
  pair(): Promise<ConnectorPairCode> {
    const config = this.deps.settings()
    if (!config.enabled) {
      return Promise.reject(new Error('Turn on Chat app in Settings → Familiar first.'))
    }
    const status = this.status()
    if (status.state !== 'connected') {
      return Promise.reject(new Error(this.notConnected(config.provider, status)))
    }
    return this.pairing.start(config.provider)
  }

  /** Clear the pairing and the registered commands. */
  unpair(): Promise<void> {
    return this.pairing.unpair(this.deps.settings().provider)
  }

  /** Post the test message, whose Approve and Deny do nothing but come back. */
  async sendTest(): Promise<void> {
    const config = this.deps.settings()
    const adapter = this.adapter
    const status = this.status()
    if (!config.enabled) throw new Error('Turn on Chat app in Settings → Familiar first.')
    if (!adapter || status.state !== 'connected') {
      throw new Error(this.notConnected(config.provider, status))
    }
    if (!this.deps.store.getConnectorBinding(adapter.provider)) {
      throw new Error('Pair a channel first: press Pair, then run /pair in that channel.')
    }
    await adapter.send(testMessage(this.name()))
    // Each Familiar says hello as itself, so you can see its name and avatar land (U30).
    for (const speaker of this.deps.speakers?.() ?? []) {
      await adapter.send({
        title: '',
        lines: [`${escapeText(speaker.name)} here. This is how I post in this channel.`],
        speaker
      })
    }
  }

  /** Make or refresh each Familiar's webhook, while paired and connected. Never rejects. */
  async prepareSpeakers(): Promise<void> {
    const adapter = this.connected()
    const speakers = this.deps.speakers?.() ?? []
    if (!adapter?.prepareSpeakers || !speakers.length) return
    await adapter.prepareSpeakers(speakers)
  }

  /** The pairing, while the adapter is connected and paired; null otherwise. */
  live(): ConnectorBinding | null {
    const adapter = this.connected()
    return adapter ? this.deps.store.getConnectorBinding(adapter.provider) : null
  }

  /**
   * Edit a message in the thread map, queued behind any send in flight. False
   * when it couldn't be: not connected, or Discord refused (a deleted message).
   */
  editSent(ref: ConnectorRef, msg: OutboundMessage): Promise<boolean> {
    let ok = false
    return this.inOrder(async () => {
      const adapter = this.connected()
      if (!adapter || adapter.provider !== ref.provider) return null
      const { provider, channelId, messageId, threadId } = ref
      try {
        await adapter.edit({ provider, channelId, messageId, ...(threadId && { threadId }) }, msg)
        ok = true
      } catch (err) {
        console.warn(`[familiar] connector edit of ${ref.messageId} failed:`, errorText(err))
      }
      return null
    }).then(
      () => ok,
      () => false
    )
  }

  /** The token was saved or cleared: unpair (a new token is a new bot) and reconnect with it. */
  tokenChanged(provider: ConnectorProvider): Promise<void> {
    if (this.disposed) return Promise.resolve()
    this.pairing.tokenChanged(provider)
    return this.restart()
  }

  /** Stop for good, with FamiliarHost. */
  dispose(): Promise<void> {
    this.disposed = true
    // The store closes with the host: waiting notices are dropped, not sent.
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.parts.forEach((p) => p.done(null))
    }
    this.pending.clear()
    return this.enqueue(() => this.stopAdapter())
  }

  private dispatch(provider: ConnectorProvider, event: InboundEvent): void {
    if (this.disposed || this.adapter?.provider !== provider) return
    const binding = this.deps.store.getConnectorBinding(provider)
    if (!acceptsInbound(binding, event)) return
    if (event.kind === 'command' && event.name === 'pair') {
      return this.handle(event.kind, async () => {
        // The webhooks are made on pairing (U30), so the first post already has them.
        if (!(await this.pairing.claim(provider, event))) return
        await this.prepareSpeakers()
        this.deps.onLive?.()
      })
    }
    if (event.kind === 'action' && isTestAction(event.actionId)) {
      return this.handle(event.kind, () => event.ack(testAnswer(this.name(), event.actionId)))
    }
    if (binding) this.handle(event.kind, () => this.deps.inbound?.(event, binding))
  }

  /** Run an inbound handler in the background; a failure only logs. */
  private handle(kind: string, work: () => unknown): void {
    try {
      Promise.resolve(work()).catch((err) =>
        console.warn(`[familiar] connector ${kind} failed:`, errorText(err))
      )
    } catch (err) {
      console.warn(`[familiar] connector ${kind} failed:`, errorText(err))
    }
  }

  private name(): string {
    return this.deps.name?.().trim() || 'Familiar'
  }

  private notConnected(provider: ConnectorProvider, status: ConnectorStatus): string {
    const app = appName(provider)
    if (status.state === 'error' && status.message) return status.message
    if (status.state === 'connecting') return `Still connecting to ${app}. Try again in a moment.`
    return `${app} isn't connected. Save the bot token in Settings → Familiar → Chat app.`
  }

  private async startAdapter(provider: ConnectorProvider): Promise<void> {
    const adapter = this.deps.createAdapter(provider, this.context(provider))
    if (!adapter) {
      this.failure = { provider, message: `Kleron has no ${provider} connector yet.` }
      return
    }
    this.adapter = adapter
    try {
      await adapter.start((event) => this.dispatch(provider, event))
    } catch (err) {
      this.adapter = null
      this.failure = { provider, message: errorText(err) }
      console.warn(`[familiar] the ${provider} connector failed to start:`, errorText(err))
      await adapter.stop().catch(() => {
        // the adapter never started, so there may be nothing to stop; the start failure is logged above
      })
    }
  }

  /** The store, as an adapter sees it. Goes quiet once the hub is disposed (the store closes). */
  private context(provider: ConnectorProvider): ConnectorAdapterContext {
    const { store } = this.deps
    return {
      binding: () => (this.disposed ? null : store.getConnectorBinding(provider)),
      threadFor: (key) =>
        this.disposed
          ? null
          : (store.latestConnectorRef(provider, 'request', key)?.threadId ?? null),
      lastSeen: (channelId) =>
        this.disposed ? null : store.getConnectorCursor(provider, channelId),
      markSeen: (channelId, messageId) => {
        if (!this.disposed) store.setConnectorCursor(provider, channelId, messageId)
      },
      caughtUp: () => {
        if (this.disposed) return
        this.handle('re-post', () => this.repost(provider))
        this.handle('webhooks', async () => {
          await this.prepareSpeakers()
          this.deps.onLive?.()
        })
      },
      ...(store.getConnectorWebhook && {
        webhook: (channelId, familiar) =>
          this.disposed
            ? null
            : (store.getConnectorWebhook?.(provider, channelId, familiar) ?? null)
      }),
      ...(store.saveConnectorWebhook && {
        saveWebhook: async (hook) => {
          if (!this.disposed) await store.saveConnectorWebhook?.(hook)
        }
      }),
      ...(store.canSaveConnectorWebhook && {
        canSaveWebhook: () => store.canSaveConnectorWebhook?.() ?? true
      }),
      ...(store.deleteConnectorWebhook && {
        dropWebhook: (channelId, familiar) => {
          if (!this.disposed) store.deleteConnectorWebhook?.(provider, channelId, familiar)
        }
      })
    }
  }

  private async stopAdapter(): Promise<void> {
    const adapter = this.adapter
    this.adapter = null
    if (!adapter) return
    try {
      await adapter.stop()
    } catch (err) {
      console.warn(`[familiar] the ${adapter.provider} connector failed to stop:`, errorText(err))
    }
  }

  /** Run a step after the ones before it. Never rejects, so callers may leave it unawaited. */
  private enqueue(step: () => Promise<void>): Promise<void> {
    this.queue = this.queue
      .then(step)
      .catch((err) => console.warn('[familiar] connector start or stop failed:', errorText(err)))
    return this.queue
  }
}

/** Send a notice to the chat app in the background; a failure only logs. */
export function deliverConnector(notice: FamiliarNotice, hub: ConnectorHub | null): void {
  if (!notice.connector || !hub) return
  hub
    .deliver(notice)
    .catch((err) =>
      console.warn(`[familiar] connector "${notice.connector}" failed:`, errorText(err))
    )
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
