// familiar/connectors/hub.ts — the one ConnectorHub (spec-familiar-connectors
// C3, C4, C8, §3.2). It owns the live adapter and the pairing, follows
// `familiar.connector.enabled` and `.provider` with FamiliarHost, renders
// notices into OutboundMessages and drops every inbound event that isn't the
// paired owner in the paired channel. Electron-free, so it tests with a fake
// adapter.

import type { FamiliarNotice, FamiliarPushEvent } from '../../../shared/familiar/types'
import { waitingLine } from '../push'
import type { FamiliarStore } from '../store'
import type {
  ChatConnector,
  ConnectorAdapterContext,
  ConnectorBinding,
  ConnectorConfig,
  ConnectorProvider,
  ConnectorStatus,
  InboundEvent,
  MessageRef,
  OutboundMessage
} from './types'

export interface ConnectorHubDeps {
  store: Pick<
    FamiliarStore,
    'getConnectorBinding' | 'latestConnectorRef' | 'getConnectorCursor' | 'setConnectorCursor'
  >
  settings: () => ConnectorConfig
  /** A provider's adapter, or null when Kleron has none for it yet. */
  createAdapter: (provider: ConnectorProvider, ctx: ConnectorAdapterContext) => ChatConnector | null
  /**
   * An inbound event that passed the owner check (C8). `binding` is null only
   * for a `pair` command while the provider is unpaired.
   */
  inbound?: (event: InboundEvent, binding: ConnectorBinding | null) => void | Promise<void>
}

/** Events that mention the owner, so the phone pings. */
const MENTIONS: ReadonlySet<FamiliarPushEvent> = new Set(['approval', 'parked'])

/**
 * C8: the paired owner, in the paired channel. Unpaired, only a `pair` command
 * gets through (its code is checked by whoever handles it).
 */
export function acceptsInbound(binding: ConnectorBinding | null, event: InboundEvent): boolean {
  if (!binding) return event.kind === 'command' && event.name === 'pair'
  const channelId = event.kind === 'action' ? event.ref.channelId : event.channelId
  return event.userId === binding.ownerUserId && channelId === binding.channelId
}

/** A notice as a message: its title and what waits on you, like push. */
export function renderNotice(notice: FamiliarNotice, event: FamiliarPushEvent): OutboundMessage {
  return {
    title: notice.title,
    lines: [waitingLine(notice.waiting)],
    ...(MENTIONS.has(event) && { mentionOwner: true })
  }
}

export class ConnectorHub {
  private adapter: ChatConnector | null = null
  /** Why the wanted adapter isn't running; cleared when the wanted provider changes. */
  private failure: { provider: ConnectorProvider; message: string } | null = null
  /** Starts and stops run one at a time, in order. */
  private queue: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(private readonly deps: ConnectorHubDeps) {}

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
   * the adapter is connected and paired. Resolves to what was sent, or null.
   */
  async deliver(notice: FamiliarNotice): Promise<MessageRef | null> {
    const event = notice.connector
    const adapter = this.adapter
    if (!event || !adapter || this.disposed) return null
    const config = this.deps.settings()
    if (!config.enabled || !config.events[event]) return null
    if (adapter.status().state !== 'connected') return null
    if (!this.deps.store.getConnectorBinding(adapter.provider)) return null
    return adapter.send(renderNotice(notice, event))
  }

  /** Stop for good, with FamiliarHost. */
  dispose(): Promise<void> {
    this.disposed = true
    return this.enqueue(() => this.stopAdapter())
  }

  private dispatch(provider: ConnectorProvider, event: InboundEvent): void {
    if (this.disposed || this.adapter?.provider !== provider) return
    const binding = this.deps.store.getConnectorBinding(provider)
    if (!acceptsInbound(binding, event)) return
    try {
      Promise.resolve(this.deps.inbound?.(event, binding)).catch((err) =>
        console.warn(`[familiar] connector ${event.kind} failed:`, errorText(err))
      )
    } catch (err) {
      console.warn(`[familiar] connector ${event.kind} failed:`, errorText(err))
    }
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
      await adapter.stop().catch(() => {})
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
      }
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
