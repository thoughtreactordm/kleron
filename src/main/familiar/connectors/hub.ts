// familiar/connectors/hub.ts — the one ConnectorHub (spec-familiar-connectors
// C3, C4, C8, §3.2). It owns the live adapter and the pairing, follows
// `familiar.connector.enabled` and `.provider` for the squad, and drops every
// inbound event that isn't the paired owner in the paired channel.
// Electron-free, so it tests with a fake adapter.

import { hostname } from 'os'
import type {
  ConnectorPairCode,
  FamiliarConnectorStatus
} from '../../../shared/familiar/connectors'
import type { ConnectorTables, ConnectorWebhookTable } from './connectorTables'
import {
  ConnectorPairing,
  isTestAction,
  testAnswer,
  testMessage,
  type PairingPlatform
} from './pairing'
import { escapeText, fit } from './render'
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
  type OutboundMessage
} from './types'

export interface ConnectorHubDeps {
  store: ConnectorTables &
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
  now?: () => number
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
   * Post to the owner in the chat, at once, in the request's thread when
   * `threadKey` is a request.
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

  /** The adapter, when it's connected and paired; null otherwise. */
  private connected(): ChatConnector | null {
    const adapter = this.adapter
    if (!adapter || this.disposed || adapter.status().state !== 'connected') return null
    return this.deps.store.getConnectorBinding(adapter.provider) ? adapter : null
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

  /** Stop for good, with the squad. */
  dispose(): Promise<void> {
    this.disposed = true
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

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
