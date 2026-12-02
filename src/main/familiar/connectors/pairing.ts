// familiar/connectors/pairing.ts — pairing a chat app (spec-familiar-connectors
// §3.5, C8). The token is checked against the provider, Settings offers an
// invite link, Pair registers `/pair` wherever the bot is and mints a 6-digit
// code for 10 minutes, and a matching `/pair code:…` binds that owner in that
// channel. Unpair, or a new token, clears the binding. The hub owns one of
// these; the provider's side is a `PairingPlatform`. Electron-free.

import { randomInt } from 'crypto'
import { errorMessage } from '../../../shared/errorStrategy'
import type { ConnectorPairCode } from '../../../shared/familiar/connectors'
import type { ConnectorTables } from './connectorTables'
import { DISCORD_COMMANDS } from './discord'
import { DiscordRest, isHttpError } from './discord/rest'
import type { ConnectorProvider, InboundEvent, OutboundMessage } from './types'

/** How long a pair code works. */
export const PAIR_CODE_TTL_MS = 10 * 60_000

/** Wrong codes before the open one is burned, so it can't be guessed. */
export const PAIR_ATTEMPTS = 5

/** A failed token check is asked again after this; a working one is kept until the token changes. */
const IDENTITY_RETRY_MS = 30_000

/**
 * The invite's permissions, and nothing more: View Channel (1 << 10), Send
 * Messages (1 << 11), Embed Links (1 << 14), Read Message History (1 << 16),
 * Manage Webhooks (1 << 29), Create Public Threads (1 << 35) and Send Messages
 * in Threads (1 << 38). Embed Links and Manage Webhooks let each Familiar post
 * as itself (spec-familiar-squad U30); without them it falls back to the bot.
 */
export const DISCORD_INVITE_PERMISSIONS = '309774601216'

/** A server install (`integration_type=0`): a user install leaves the bot in no server. */
export function discordInviteUrl(appId: string): string {
  return (
    'https://discord.com/oauth2/authorize' +
    `?client_id=${encodeURIComponent(appId)}` +
    '&scope=bot%20applications.commands' +
    `&permissions=${DISCORD_INVITE_PERMISSIONS}` +
    '&integration_type=0'
  )
}

/** The bot a token belongs to. */
export interface BotIdentity {
  id: string
  name: string
  inviteUrl: string
}

/** What pairing needs from a provider. */
export interface PairingPlatform {
  /** Check the token: the bot's name and its invite link. */
  identify(): Promise<BotIdentity>
  /** The servers the bot is in. */
  guilds(): Promise<string[]>
  /** Register Kleron's commands on a server, or clear them. */
  commands(guildId: string, on: boolean): Promise<void>
  /** Whether the bot can see a channel, so it can post there. */
  canSee(channelId: string): Promise<boolean>
}

/** Discord's side of pairing, or null without a token. */
export function discordPairing(token: string, rest?: DiscordRest): PairingPlatform | null {
  if (!token.trim()) return null
  const api = rest ?? new DiscordRest({ token })
  let appId: Promise<string> | null = null
  const app = (): Promise<string> =>
    (appId ??= api
      .application()
      .then((a) => a.id)
      .catch((err) => {
        // rethrown below: the caller sees the error; only the cached lookup is cleared so it retries
        appId = null
        throw err
      }))
  return {
    async identify() {
      try {
        const [me, id] = await Promise.all([api.me(), app()])
        return { id: me.id, name: me.username ?? 'your bot', inviteUrl: discordInviteUrl(id) }
      } catch (err) {
        if (isHttpError(err, 401)) {
          throw new Error(
            'Discord refused the bot token. Copy it again from the Developer Portal (Bot → Reset Token) and paste it here.'
          )
        }
        throw err
      }
    },
    guilds: async () => (await api.guilds()).map((g) => g.id),
    async commands(guildId, on) {
      await api.putGuildCommands(await app(), guildId, on ? DISCORD_COMMANDS : [])
    },
    async canSee(channelId) {
      try {
        await api.getChannel(channelId)
        return true
      } catch (err) {
        if (isHttpError(err, 403) || isHttpError(err, 404)) return false
        throw err
      }
    }
  }
}

// ── The test message (§3.6's catalogue: "Name: test message", no-op buttons) ──

const TEST_ACTIONS: Readonly<Record<string, string>> = {
  'test:approve': 'Approve',
  'test:deny': 'Deny'
}

export const isTestAction = (actionId: string): boolean => actionId in TEST_ACTIONS

export function testMessage(name: string): OutboundMessage {
  return {
    title: `${name}: test message`,
    lines: ['Approve and Deny do nothing here. Tap one to check buttons reach Kleron.'],
    actions: [
      { id: 'test:approve', label: 'Approve', style: 'primary' },
      { id: 'test:deny', label: 'Deny', style: 'danger' }
    ]
  }
}

/** The test message once a button came back: the buttons go, the line says which. */
export function testAnswer(name: string, actionId: string): OutboundMessage {
  return {
    title: `${name}: test message`,
    lines: [`${TEST_ACTIONS[actionId] ?? 'A button'} reached Kleron. Buttons work.`]
  }
}

// ── Pairing ───────────────────────────────────────────────────────────────────

export interface PairingDeps {
  store: Pick<
    ConnectorTables,
    | 'getConnectorBinding'
    | 'saveConnectorBinding'
    | 'deleteConnectorBinding'
    | 'clearConnectorCursors'
  >
  /** The provider's side, made from its saved token; null without one. */
  platform: (provider: ConnectorProvider) => PairingPlatform | null
  /** This machine's name, for "Paired with Kleron on host". */
  host: () => string
  /** The pairing or the open code changed. */
  changed?: () => void
  now?: () => number
  code?: () => string
}

type CommandEvent = Extract<InboundEvent, { kind: 'command' }>

interface OpenCode extends ConnectorPairCode {
  provider: ConnectorProvider
  misses: number
}

export class ConnectorPairing {
  private open: OpenCode | null = null
  private readonly identities = new Map<
    ConnectorProvider,
    { answer: Promise<BotIdentity>; failedAt: number | null }
  >()
  private readonly now: () => number

  constructor(private readonly deps: PairingDeps) {
    this.now = deps.now ?? Date.now
  }

  /** The bot behind the saved token, or null without one. Rejects with why the token failed. */
  identity(provider: ConnectorProvider): Promise<BotIdentity> | null {
    const known = this.identities.get(provider)
    if (known && (known.failedAt === null || this.now() - known.failedAt < IDENTITY_RETRY_MS)) {
      return known.answer
    }
    const platform = this.deps.platform(provider)
    if (!platform) {
      this.identities.delete(provider)
      return null
    }
    const entry = { answer: platform.identify(), failedAt: null as number | null }
    entry.answer.catch(() => {
      // the caller awaiting entry.answer gets the error (shown as tokenError); this only stamps the retry clock
      entry.failedAt = this.now()
    })
    this.identities.set(provider, entry)
    return entry.answer
  }

  /** The code waiting to be typed, while it still works. */
  pending(provider: ConnectorProvider): ConnectorPairCode | null {
    const open = this.open
    if (!open || open.provider !== provider) return null
    if (this.now() >= open.expiresAt) {
      this.open = null
      return null
    }
    return { code: open.code, expiresAt: open.expiresAt }
  }

  /**
   * Register `/pair` on every server the bot is in (one it joined after the
   * session started has none yet) and mint a code. Replaces an open code.
   */
  async start(provider: ConnectorProvider): Promise<ConnectorPairCode> {
    if (this.deps.store.getConnectorBinding(provider)) {
      throw new Error('Already paired. Unpair first to pair another channel.')
    }
    const platform = this.deps.platform(provider)
    if (!platform) throw new Error('Save the bot token first.')
    const guilds = await platform.guilds()
    if (!guilds.length) {
      throw new Error(
        "The bot isn't in a server yet. Use Invite bot, add it to your private server, then pair again."
      )
    }
    await Promise.all(guilds.map((g) => platform.commands(g, true)))
    const code = (this.deps.code ?? randomCode)()
    const expiresAt = this.now() + PAIR_CODE_TTL_MS
    this.open = { provider, code, expiresAt, misses: 0 }
    this.deps.changed?.()
    return { code, expiresAt }
  }

  /**
   * A `/pair` that passed the hub's owner check. A wrong or expired code, or
   * none open, does nothing and says nothing (C8). True when it paired.
   */
  async claim(provider: ConnectorProvider, event: CommandEvent): Promise<boolean> {
    const open = this.open
    if (!open || !this.pending(provider)) return false
    if ((event.args.code ?? '').trim() !== open.code) {
      if (++open.misses >= PAIR_ATTEMPTS) {
        this.open = null
        this.deps.changed?.()
      }
      return false
    }
    this.open = null
    const binding = {
      provider,
      ...(event.guildId && { guildId: event.guildId }),
      channelId: event.channelId,
      ownerUserId: event.userId,
      pairedAt: this.now()
    }
    this.deps.store.saveConnectorBinding(binding)
    this.deps.changed?.()
    const platform = this.deps.platform(provider)
    const visible = platform ? await platform.canSee(binding.channelId).catch(() => true) : true
    if (platform) void this.narrow(platform, binding.guildId)
    await event.reply({
      title: `Paired with Kleron on ${this.deps.host()}`,
      lines: [
        visible
          ? 'Notices land in this channel from now on, and only you can act on them.'
          : "The bot can't see this channel yet. Add it to the channel's permissions so it can post here."
      ]
    })
    return true
  }

  /** Clear the pairing and its commands. The thread map stays, as the store keeps it. */
  async unpair(provider: ConnectorProvider): Promise<void> {
    if (this.open?.provider === provider) this.open = null
    const binding = this.deps.store.getConnectorBinding(provider)
    this.forget(provider)
    this.deps.changed?.()
    if (!binding?.guildId) return
    try {
      await this.deps.platform(provider)?.commands(binding.guildId, false)
    } catch (err) {
      // Unpaired either way: a leftover `/pair` only works with a fresh code.
      console.warn('[familiar] clearing the chat app commands failed:', errorMessage(err))
    }
  }

  /** A new token is a new bot: clear its pairing and what's known about the old one. */
  tokenChanged(provider: ConnectorProvider): void {
    this.identities.delete(provider)
    if (this.open?.provider === provider) this.open = null
    this.forget(provider)
    this.deps.changed?.()
  }

  private forget(provider: ConnectorProvider): void {
    this.deps.store.deleteConnectorBinding(provider)
    // Catch-up floors belong to the old pairing: a new one starts from now.
    this.deps.store.clearConnectorCursors(provider)
  }

  /** Commands only on the paired server, as §3.3 has them. */
  private async narrow(platform: PairingPlatform, keep: string | undefined): Promise<void> {
    try {
      const guilds = await platform.guilds()
      await Promise.all(guilds.filter((g) => g !== keep).map((g) => platform.commands(g, false)))
    } catch (err) {
      console.warn('[familiar] clearing commands on other servers failed:', errorMessage(err))
    }
  }
}

function randomCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}
