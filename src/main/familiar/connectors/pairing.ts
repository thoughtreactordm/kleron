// Pairing a chat app: checks the token, mints the 6-digit code, and binds the owner and channel
// that send it back.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import { randomInt } from 'crypto'
import type { ConnectorPairCode } from '../../../shared/familiar/connectors'
import type { ConnectorTables } from './connectorTables'
import { DISCORD_COMMANDS } from './discord'
import { DiscordRest, isHttpError } from './discord/rest'
import type { ConnectorProvider, InboundEvent, OutboundMessage } from './types'

export const PAIR_CODE_TTL_MS = 10 * 60_000

/** Wrong codes before the open one is burned, so it can't be guessed. */
export const PAIR_ATTEMPTS = 5

/** A failed token check is asked again after this; a working one is kept until the token changes. */
const IDENTITY_RETRY_MS = 30_000

export const DISCORD_INVITE_PERMISSIONS = '309774601216'

export function discordInviteUrl(appId: string): string {
  return (
    'https://discord.com/oauth2/authorize' +
    `?client_id=${encodeURIComponent(appId)}` +
    '&scope=bot%20applications.commands' +
    `&permissions=${DISCORD_INVITE_PERMISSIONS}` +
    '&integration_type=0'
  )
}

export interface BotIdentity {
  id: string
  name: string
  inviteUrl: string
}

export interface PairingPlatform {
  identify(): Promise<BotIdentity>

  guilds(): Promise<string[]>

  commands(guildId: string, on: boolean): Promise<void>

  canSee(channelId: string): Promise<boolean>
}

export function discordPairing(token: string, rest?: DiscordRest): PairingPlatform | null {
  if (!token.trim()) return null
  const api = rest ?? new DiscordRest({ token })
  let appId: Promise<string> | null = null
  const app = (): Promise<string> =>
    (appId ??= api
      .application()
      .then((a) => a.id)
      .catch((err) => {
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

export function testAnswer(name: string, actionId: string): OutboundMessage {
  return {
    title: `${name}: test message`,
    lines: [`${TEST_ACTIONS[actionId] ?? 'A button'} reached Kleron. Buttons work.`]
  }
}

export interface PairingDeps {
  store: Pick<
    ConnectorTables,
    | 'getConnectorBinding'
    | 'saveConnectorBinding'
    | 'deleteConnectorBinding'
    | 'clearConnectorCursors'
  >

  platform: (provider: ConnectorProvider) => PairingPlatform | null

  host: () => string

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
      entry.failedAt = this.now()
    })
    this.identities.set(provider, entry)
    return entry.answer
  }

  pending(provider: ConnectorProvider): ConnectorPairCode | null {
    const open = this.open
    if (!open || open.provider !== provider) return null
    if (this.now() >= open.expiresAt) {
      this.open = null
      return null
    }
    return { code: open.code, expiresAt: open.expiresAt }
  }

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
    const visible = platform
      ? await platform.canSee(binding.channelId).catch((err) => {
          recordDiagnostic({
            level: 'warn',
            tag: 'squad:pairing-visibility',
            msg: 'channel visibility check failed; notice claims channel is private',
            data: { channelId: binding.channelId, error: serializeError(err) }
          })
          return true
        })
      : true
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

  async unpair(provider: ConnectorProvider): Promise<void> {
    if (this.open?.provider === provider) this.open = null
    const binding = this.deps.store.getConnectorBinding(provider)
    this.forget(provider)
    this.deps.changed?.()
    if (!binding?.guildId) return
    try {
      await this.deps.platform(provider)?.commands(binding.guildId, false)
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'familiar',
        msg: 'clearing the chat app commands failed',
        data: { error: serializeError(err) }
      })
    }
  }

  tokenChanged(provider: ConnectorProvider): void {
    this.identities.delete(provider)
    if (this.open?.provider === provider) this.open = null
    this.forget(provider)
    this.deps.changed?.()
  }

  private forget(provider: ConnectorProvider): void {
    this.deps.store.deleteConnectorBinding(provider)

    this.deps.store.clearConnectorCursors(provider)
  }

  private async narrow(platform: PairingPlatform, keep: string | undefined): Promise<void> {
    try {
      const guilds = await platform.guilds()
      await Promise.all(guilds.filter((g) => g !== keep).map((g) => platform.commands(g, false)))
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'familiar',
        msg: 'clearing commands on other servers failed',
        data: { error: serializeError(err) }
      })
    }
  }
}

function randomCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}
