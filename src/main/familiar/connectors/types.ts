// familiar/connectors/types.ts — the chat connector seam (spec-familiar-connectors
// C3, §3.1). One `ChatConnector` per provider, behind the one `ConnectorHub`.
// Adapters know nothing about Familiar: the hub renders notices into
// `OutboundMessage`s and dispatches `InboundEvent`s. Nothing outside
// `src/main/familiar/` imports this module (C4).

import type { FamiliarPushEvent } from '../../../shared/familiar/types'
import type { SettingsSchema } from '../../../shared/settings/types'

export type ConnectorProvider = SettingsSchema['familiar.connector.provider']

/** The chat app's name, as the owner knows it. */
export function appName(provider: ConnectorProvider): string {
  return provider === 'discord' ? 'Discord' : 'Telegram'
}

export interface OutboundMessage {
  /** Groups messages: a request id opens or reuses a thread; undefined is the main channel. */
  threadKey?: string
  /** A new thread's name, as plain text (thread names don't render markdown); the title otherwise. */
  threadName?: string
  /** Already escaped by the hub for this provider. */
  title: string
  /** Already escaped by the hub for this provider. */
  lines: string[]
  /**
   * Long-form text the Familiar wrote itself (a brief, a finished request's
   * answer), already made safe by the hub's `formatText`: markdown kept, links
   * and mentions inert. Discord shows each as an embed, after the lines.
   */
  prose?: string[]
  /** At most 5 (Discord's row limit). */
  actions?: ConnectorAction[]
  /** Approvals and parked runs: forces a phone ping. */
  mentionOwner?: boolean
}

export interface ConnectorAction {
  /** Encoded by the hub, at most 64 bytes (Telegram's callback_data limit). */
  id: string
  label: string
  style: 'primary' | 'danger' | 'secondary'
}

/**
 * A sent message. `channelId` is always the bound channel, also for a message
 * in a thread; `threadId` is the thread's own id.
 */
export interface MessageRef {
  provider: ConnectorProvider
  channelId: string
  messageId: string
  threadId?: string
}

/**
 * Something that happened in the chat app. `channelId` is the channel the event
 * came from, also for a reply in a thread (the thread's own id is `threadId`),
 * so the hub's owner check (C8) is one comparison.
 */
export type InboundEvent =
  | {
      kind: 'action'
      actionId: string
      ref: MessageRef
      userId: string
      ack: (outcome: OutboundMessage) => Promise<void>
    }
  | {
      kind: 'text'
      text: string
      threadId?: string
      userId: string
      channelId: string
      /** How many files came with it; they aren't read (§4). */
      attachments?: number
    }
  | {
      kind: 'command'
      name: 'tell' | 'status' | 'pause' | 'resume' | 'pair'
      args: Record<string, string>
      userId: string
      channelId: string
      /** Discord's server the command was run in; what `/pair` binds. */
      guildId?: string
      reply: (msg: OutboundMessage) => Promise<void>
    }
  | {
      /** The owner is typing a command option the chat app autocompletes (Discord). */
      kind: 'suggest'
      name: 'tell'
      option: string
      /** What's typed in the option so far. */
      query: string
      userId: string
      channelId: string
      /** At most 25 (Discord's limit); `value` is what the command then gets. */
      respond: (choices: { name: string; value: string }[]) => Promise<void>
    }

export interface ConnectorStatus {
  state: 'off' | 'connecting' | 'connected' | 'error'
  /** Why it's in `error`, for the Settings badge. */
  message?: string
}

export interface ChatConnector {
  readonly provider: ConnectorProvider
  start(onInbound: (e: InboundEvent) => void): Promise<void>
  stop(): Promise<void>
  send(msg: OutboundMessage): Promise<MessageRef>
  edit(ref: MessageRef, msg: OutboundMessage): Promise<void>
  status(): ConnectorStatus
}

/** The pairing (C8): one owner in one channel; every other user and channel is ignored. */
export interface ConnectorBinding {
  provider: ConnectorProvider
  /** Discord's server; a Telegram chat has none. */
  guildId?: string
  channelId: string
  ownerUserId: string
  pairedAt: number
}

/** What a thread-map row points at (§3.2). */
export type ConnectorRefKind = 'approval' | 'request' | 'brief'

/** One sent message in the thread map (`connector_refs`). */
export interface ConnectorRef {
  provider: ConnectorProvider
  kind: ConnectorRefKind
  /** The approval id, the request's card id, or the brief's day. */
  itemId: string
  channelId: string
  messageId: string
  threadId: string | null
  createdAt: number
}

/**
 * What happened to a request in Kleron, noted in its thread (C12): you
 * answered it in the window, or it was withdrawn before it started.
 */
export type RequestNote =
  | { kind: 'replied'; text: string }
  | { kind: 'withdrawn'; headline: string }

/** The `familiar.connector.*` settings the hub reads, per call so an edit applies at once. */
export interface ConnectorConfig {
  enabled: boolean
  provider: ConnectorProvider
  detail: SettingsSchema['familiar.connector.detail']
  allowApprove: boolean
  /** Each event's own switch. */
  events: Record<FamiliarPushEvent, boolean>
}

/** What an adapter is built with: the hub's store, read when it's needed. */
export interface ConnectorAdapterContext {
  /** The pairing it sends to and catches up on. */
  binding(): ConnectorBinding | null
  /** The thread a `threadKey` (a request's card id) already has in the thread map, or null. */
  threadFor(threadKey: string): string | null
  /** Catch-up's floor: the newest message seen in a channel or thread, kept across restarts. */
  lastSeen(channelId: string): string | null
  markSeen(channelId: string, messageId: string): void
  /**
   * A fresh session finished catching up (§3.4): the hub re-posts approvals
   * still pending from before it, since clicks made while away were lost (§7).
   */
  caughtUp(): void
}
