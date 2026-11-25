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
  /**
   * The Familiar who says it (spec-familiar-squad U30). On Discord a message
   * without buttons goes through that Familiar's channel webhook, so it shows
   * under its name and avatar. One with buttons, or one sent while webhooks
   * can't be used, comes from the bot with the Familiar as the embed author.
   */
  speaker?: ConnectorSpeaker
}

/** A Familiar as the chat app shows it. */
export interface ConnectorSpeaker {
  /** The Familiar's id: its webhook's key. */
  id: string
  name: string
  /** Its avatar kit render, when the window has drawn one. */
  avatar?: SpeakerAvatar
}

/** An avatar render: a PNG, and a key that changes when the picture does. */
export interface SpeakerAvatar {
  key: string
  /** Base64, without a data: prefix. */
  png: string
}

/**
 * A Familiar's channel webhook (U30). Its avatar is uploaded to the chat app
 * once, which then serves it from its own CDN: that URL is the embed author's
 * icon on the bot's posts too, so Kleron serves nothing itself.
 */
export interface ConnectorWebhook {
  provider: ConnectorProvider
  channelId: string
  familiar: string
  webhookId: string
  token: string
  /** The `SpeakerAvatar.key` last uploaded, or null when it has none yet. */
  avatarKey: string | null
  /** The chat app's URL for that avatar, or null. */
  avatarUrl: string | null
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
  /**
   * Make sure each Familiar can post as itself: create its webhook in the
   * paired channel, or upload a changed avatar to it. Never rejects.
   */
  prepareSpeakers?(speakers: ConnectorSpeaker[]): Promise<void>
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

/** What a thread-map row points at (§3.2); `ask` is a squad ask (spec-familiar-squad U31). */
export type ConnectorRefKind = 'approval' | 'request' | 'brief' | 'ask'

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
  detail: 'summaries' | 'counts'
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
  /** A Familiar's webhook in a channel, or null (U30). Absent where the store keeps none. */
  webhook?(channelId: string, familiar: string): ConnectorWebhook | null
  /** Keep a webhook, its token encrypted (WS38-1). Rejects when the token can't be kept. */
  saveWebhook?(hook: ConnectorWebhook): void | Promise<void>
  dropWebhook?(channelId: string, familiar: string): void
  /**
   * Whether a new webhook's token could be kept. False (no keyring, fallback
   * off): make none, and the bot posts instead. Absent reads as true.
   */
  canSaveWebhook?(): boolean
}
