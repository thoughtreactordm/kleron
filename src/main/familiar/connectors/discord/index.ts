// The Discord ChatConnector: Gateway in, REST out. Interactions must be acked inside Discord's 3
// s window.
import { recordDiagnostic } from '../../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import type {
  ChatConnector,
  ConnectorAction,
  ConnectorAdapterContext,
  ConnectorBinding,
  ConnectorSpeaker,
  ConnectorStatus,
  ConnectorWebhook,
  InboundEvent,
  MessageRef,
  OutboundMessage
} from '../types'
import { DiscordGateway, type SocketFactory } from './gateway'
import {
  DiscordRest,
  isHttpError,
  type DiscordChannel,
  type DiscordCommand,
  type DiscordMessage,
  type DiscordUser,
  webhookAvatarUrl
} from './rest'

export const DEFER_AFTER_MS = 2_000

const MESSAGE_LIMIT = 2000
const THREAD_NAME_LIMIT = 100
const BUTTON_LABEL_LIMIT = 80
const CATCH_UP_PAGE = 100

const CATCH_UP_PAGES = 5

const CALLBACK = {
  message: 4,
  deferredMessage: 5,
  deferredUpdate: 6,
  update: 7,
  autocomplete: 8
} as const

const INTERACTION = { command: 2, component: 3, autocomplete: 4 } as const

const MAX_CHOICES = 25
const MAX_CHOICE_CHARS = 100

const MISSING_PERMISSIONS = 50013

/**
 * After a refusal, webhooks are tried again this much later: you may have granted the
 * permission.
 */
export const WEBHOOK_RETRY_MS = 10 * 60_000

const WEBHOOK_NAME_LIMIT = 80

const EPHEMERAL = 1 << 6

const BUTTON_STYLE: Record<ConnectorAction['style'], number> = {
  primary: 1,
  secondary: 2,
  danger: 4
}

const COMMAND_NAMES = ['tell', 'status', 'pause', 'resume', 'pair'] as const
type CommandName = (typeof COMMAND_NAMES)[number]

export const DISCORD_COMMANDS: DiscordCommand[] = [
  {
    name: 'tell',
    description: 'Tell Familiar something to do',
    type: 1,
    options: [
      { type: 3, name: 'text', description: 'What to do', required: true },
      {
        type: 3,
        name: 'project',
        description: 'Which project takes it (needed when several are active)',
        autocomplete: true
      }
    ]
  },
  { name: 'status', description: "What's waiting on you and what's running", type: 1 },
  { name: 'pause', description: 'Pause every project access', type: 1 },
  { name: 'resume', description: 'Resume every project access', type: 1 },
  {
    name: 'pair',
    description: 'Pair this channel with Kleron',
    type: 1,
    options: [{ type: 3, name: 'code', description: 'The code Kleron shows', required: true }]
  }
]

interface DiscordInteraction {
  id: string
  token: string
  type: number
  application_id: string
  channel_id?: string
  guild_id?: string
  member?: { user?: DiscordUser }
  user?: DiscordUser
  message?: DiscordMessage
  data?: {
    name?: string
    custom_id?: string
    options?: { name: string; value: unknown; focused?: boolean }[]
  }
}

interface ReadyEvent {
  user: DiscordUser
  application?: { id: string }
  guilds: { id: string }[]
}

export interface DiscordConnectorDeps {
  token: string
  ctx: ConnectorAdapterContext
  rest?: DiscordRest
  socket?: SocketFactory
  random?: () => number
  now?: () => number
}

export class DiscordConnector implements ChatConnector {
  readonly provider = 'discord' as const
  private readonly rest: DiscordRest
  private gateway: DiscordGateway | null = null
  private onInbound: ((e: InboundEvent) => void) | null = null
  private botUserId: string | null = null
  private appId: string | null = null

  private readonly parents = new Map<string, string | null>()

  private readonly threads = new Map<string, string>()

  private readonly seen = new Map<string, string>()

  private inbound: Promise<void> = Promise.resolve()
  private readonly deferTimers = new Set<ReturnType<typeof setTimeout>>()

  private sendError: string | null = null
  private stopped = false

  private webhooksRefusedAt: number | null = null

  private toldWhy = false

  /** One create or avatar upload per Familiar at a time, so two posts don't make two webhooks. */
  private readonly preparing = new Map<string, Promise<ConnectorWebhook | null>>()

  constructor(private readonly deps: DiscordConnectorDeps) {
    this.rest = deps.rest ?? new DiscordRest({ token: deps.token })
  }

  async start(onInbound: (e: InboundEvent) => void): Promise<void> {
    if (!this.deps.token.trim()) {
      throw new Error('Add the Discord bot token in Settings → Familiars → Chat app.')
    }
    this.onInbound = onInbound
    this.stopped = false
    this.gateway = new DiscordGateway({
      token: this.deps.token,
      gatewayUrl: async () => (await this.rest.gatewayBot()).url,
      onDispatch: (type, data) => this.dispatch(type, data),
      ...(this.deps.socket && { socket: this.deps.socket }),
      ...(this.deps.random && { random: this.deps.random }),
      ...(this.deps.now && { now: this.deps.now })
    })
    await this.gateway.connect()
  }

  async stop(): Promise<void> {
    this.stopped = true
    this.gateway?.stop()
    this.gateway = null
    for (const timer of this.deferTimers) clearTimeout(timer)
    this.deferTimers.clear()
    this.onInbound = null
  }

  status(): ConnectorStatus {
    const gateway = this.gateway?.status() ?? { state: 'off' as const }
    if (gateway.state === 'connected' && this.sendError) {
      return { state: 'error', message: this.sendError }
    }
    return gateway
  }

  async send(msg: OutboundMessage): Promise<MessageRef> {
    const binding = this.binding()
    const speaker = msg.speaker
    if (speaker && !msg.actions?.length && !msg.threadKey) {
      const sent = await this.sendAs(binding, speaker, msg)
      if (sent) return sent
    }
    const payload = render(msg, binding, false, this.authorIcon(binding, speaker))
    const ref = (messageId: string, threadId?: string): MessageRef => ({
      provider: 'discord',
      channelId: binding.channelId,
      messageId,
      ...(threadId && { threadId })
    })
    return this.reporting(async () => {
      if (!msg.threadKey) {
        return ref((await this.rest.createMessage(binding.channelId, payload)).id)
      }
      const thread = this.threads.get(msg.threadKey) ?? this.deps.ctx.threadFor(msg.threadKey)
      if (thread) {
        try {
          return ref((await this.rest.createMessage(thread, payload)).id, thread)
        } catch (err) {
          if (!isHttpError(err, 404)) throw err
        }
      }
      const starter = await this.rest.createMessage(binding.channelId, payload)
      try {
        const created = await this.rest.startThread(
          binding.channelId,
          starter.id,
          clip(msg.threadName ?? msg.title, THREAD_NAME_LIMIT)
        )
        this.threads.set(msg.threadKey, created.id)
        this.parents.set(created.id, binding.channelId)
        return ref(starter.id, created.id)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'familiar',
          msg: 'discord thread start failed',
          data: { error: serializeError(err) }
        })
        return ref(starter.id)
      }
    })
  }

  async edit(ref: MessageRef, msg: OutboundMessage): Promise<void> {
    const binding = this.binding()

    const channel = ref.threadId && ref.threadId !== ref.messageId ? ref.threadId : ref.channelId
    await this.reporting(() =>
      this.rest.editMessage(
        channel,
        ref.messageId,
        render(msg, binding, true, this.authorIcon(binding, msg.speaker))
      )
    )
  }

  async prepareSpeakers(speakers: ConnectorSpeaker[]): Promise<void> {
    const binding = this.deps.ctx.binding()
    if (!binding || !this.deps.ctx.webhook) return
    for (const speaker of speakers) {
      if (this.stopped) return
      await this.webhookFor(binding, speaker)
    }
  }

  private async sendAs(
    binding: ConnectorBinding,
    speaker: ConnectorSpeaker,
    msg: OutboundMessage
  ): Promise<MessageRef | null> {
    for (let tries = 0; tries < 2; tries++) {
      const hook = await this.webhookFor(binding, speaker)
      if (!hook) return null
      try {
        const sent = await this.reporting(() =>
          this.rest.executeWebhook(hook.webhookId, hook.token, renderAs(msg, speaker))
        )
        return { provider: 'discord', channelId: binding.channelId, messageId: sent.id }
      } catch (err) {
        if (!isHttpError(err, 404) && !isHttpError(err, 401)) throw err
        this.deps.ctx.dropWebhook?.(binding.channelId, speaker.id)
      }
    }
    return null
  }

  private webhookFor(
    binding: ConnectorBinding,
    speaker: ConnectorSpeaker
  ): Promise<ConnectorWebhook | null> {
    const running = this.preparing.get(speaker.id)
    if (running) return running
    const work = this.prepareWebhook(binding, speaker)
      .catch((err) => {
        recordDiagnostic({
          level: 'warn',
          tag: 'familiar',
          msg: 'discord webhook for {speakerName} failed',
          data: { speakerName: speaker.name, error: serializeError(err) }
        })
        return null
      })
      .finally(() => this.preparing.delete(speaker.id))
    this.preparing.set(speaker.id, work)
    return work
  }

  private async prepareWebhook(
    binding: ConnectorBinding,
    speaker: ConnectorSpeaker
  ): Promise<ConnectorWebhook | null> {
    const { ctx } = this.deps
    if (!ctx.webhook || !ctx.saveWebhook) return null
    const known = ctx.webhook(binding.channelId, speaker.id)
    const avatar = speaker.avatar
    if (known && (!avatar || known.avatarKey === avatar.key)) return known
    const now = (this.deps.now ?? Date.now)()
    if (this.webhooksRefusedAt !== null && now - this.webhooksRefusedAt < WEBHOOK_RETRY_MS) {
      return known
    }

    if (ctx.canSaveWebhook && !ctx.canSaveWebhook()) return known
    const picture = avatar ? `data:image/png;base64,${avatar.png}` : null
    const name = clip(speaker.name, WEBHOOK_NAME_LIMIT)
    try {
      const made = known
        ? await this.rest.modifyWebhook(known.webhookId, { name, avatar: picture })
        : await this.rest.createWebhook(binding.channelId, { name, avatar: picture })
      this.webhooksRefusedAt = null
      const hook: ConnectorWebhook = {
        provider: 'discord',
        channelId: binding.channelId,
        familiar: speaker.id,
        webhookId: made.id,
        token: made.token ?? known?.token ?? '',
        avatarKey: avatar && made.avatar ? avatar.key : null,
        avatarUrl: webhookAvatarUrl(made)
      }
      if (!hook.token) return null
      await ctx.saveWebhook(hook)
      return hook
    } catch (err) {
      if (known && isHttpError(err, 404)) {
        ctx.dropWebhook?.(binding.channelId, speaker.id)
        return null
      }
      if (!isHttpError(err, 403) || (err.code !== null && err.code !== MISSING_PERMISSIONS)) {
        throw err
      }
      this.webhooksRefusedAt = now
      await this.tellWhy(binding)
      return known
    }
  }

  private async tellWhy(binding: ConnectorBinding): Promise<void> {
    if (this.toldWhy || this.stopped) return
    this.toldWhy = true
    try {
      await this.rest.createMessage(binding.channelId, {
        content: WEBHOOK_REFUSED,
        allowed_mentions: { parse: [] }
      })
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'familiar',
        msg: 'discord webhook notice failed',
        data: { error: serializeError(err) }
      })
    }
  }

  private authorIcon(
    binding: ConnectorBinding | null,
    speaker: ConnectorSpeaker | undefined
  ): string | null {
    if (!binding || !speaker) return null
    return this.deps.ctx.webhook?.(binding.channelId, speaker.id)?.avatarUrl ?? null
  }

  private dispatch(type: string, data: unknown): void {
    switch (type) {
      case 'READY':
        return this.ready(data as ReadyEvent)
      case 'GUILD_CREATE': {
        const d = data as { channels?: DiscordChannel[]; threads?: DiscordChannel[] }
        for (const c of d.channels ?? []) this.parents.set(c.id, null)
        for (const t of d.threads ?? []) this.parents.set(t.id, t.parent_id ?? null)
        return
      }
      case 'THREAD_CREATE':
      case 'THREAD_UPDATE': {
        const t = data as DiscordChannel
        this.parents.set(t.id, t.parent_id ?? null)
        return
      }
      case 'THREAD_LIST_SYNC':
        for (const t of (data as { threads?: DiscordChannel[] }).threads ?? []) {
          this.parents.set(t.id, t.parent_id ?? null)
        }
        return
      case 'MESSAGE_CREATE':
        return this.queue(() => this.message(data as DiscordMessage))
      case 'INTERACTION_CREATE':
        return this.interaction(data as DiscordInteraction)
    }
  }

  private ready(d: ReadyEvent): void {
    this.botUserId = d.user.id
    this.appId = d.application?.id ?? d.user.id
    const binding = this.deps.ctx.binding()

    const guilds = binding?.guildId ? [binding.guildId] : d.guilds.map((g) => g.id)
    for (const guildId of guilds) {
      this.rest.putGuildCommands(this.appId, guildId, DISCORD_COMMANDS).catch((err) =>
        recordDiagnostic({
          level: 'warn',
          tag: 'familiar',
          msg: 'discord command registration failed',
          data: { error: serializeError(err) }
        })
      )
    }
    if (binding) {
      this.queue(async () => {
        await this.catchUp(binding)
        if (!this.stopped) this.deps.ctx.caughtUp()
      })
    }
  }

  private async message(m: DiscordMessage): Promise<void> {
    if (m.author.bot || m.webhook_id) {
      // Our own posts (and other bots') never come back in as requests, but they move the floor.
      if (m.author.id === this.botUserId) await this.advance(m.channel_id, m.id)
      return
    }
    const parent = await this.parentOf(m.channel_id)

    if ((await this.advance(m.channel_id, m.id, parent)) === 'old') return
    this.emit({
      kind: 'text',
      text: m.content,
      userId: m.author.id,
      channelId: parent ?? m.channel_id,
      ...(parent && { threadId: m.channel_id }),
      ...(m.attachments?.length && { attachments: m.attachments.length })
    })
  }

  private interaction(d: DiscordInteraction): void {
    const userId = d.member?.user?.id ?? d.user?.id
    if (!userId || !d.channel_id) return
    if (d.type === INTERACTION.autocomplete && d.data?.name === 'tell') {
      const focused = d.data.options?.find((o) => o.focused)
      if (!focused) return
      const channel = d.channel_id
      void this.parentOf(channel).then((parent) =>
        this.emit({
          kind: 'suggest',
          name: 'tell',
          option: focused.name,
          query: String(focused.value ?? ''),
          userId,
          channelId: parent ?? channel,
          respond: async (choices) => {
            await this.rest.interactionCallback(d.id, d.token, {
              type: CALLBACK.autocomplete,
              data: {
                choices: choices.slice(0, MAX_CHOICES).map((c) => ({
                  name: c.name.slice(0, MAX_CHOICE_CHARS),
                  value: c.value.slice(0, MAX_CHOICE_CHARS)
                }))
              }
            })
          }
        })
      )
      return
    }
    if (d.type === INTERACTION.component && d.data?.custom_id && d.message) {
      const answer = this.answerer(d, CALLBACK.update, { type: CALLBACK.deferredUpdate })
      const message = d.message
      const channel = d.channel_id
      const actionId = d.data.custom_id
      void this.parentOf(channel).then((parent) => {
        const threadId = parent ? channel : message.thread?.id
        this.emit({
          kind: 'action',
          actionId,
          userId,
          ref: {
            provider: 'discord',
            channelId: parent ?? channel,
            messageId: message.id,
            ...(threadId && { threadId })
          },
          ack: (outcome) => {
            const binding = this.deps.ctx.binding()
            return answer(render(outcome, binding, true, this.authorIcon(binding, outcome.speaker)))
          }
        })
      })
      return
    }
    const name = d.data?.name
    if (d.type === INTERACTION.command && isCommand(name)) {
      const answer = this.answerer(d, CALLBACK.message, {
        type: CALLBACK.deferredMessage,
        data: { flags: EPHEMERAL }
      })
      const args = Object.fromEntries(
        (d.data?.options ?? []).map((o) => [o.name, String(o.value ?? '')])
      )
      const channel = d.channel_id
      void this.parentOf(channel).then((parent) =>
        this.emit({
          kind: 'command',
          name,
          args,
          userId,
          channelId: parent ?? channel,
          ...(d.guild_id && { guildId: d.guild_id }),
          reply: (msg) =>
            answer({ ...render(msg, this.deps.ctx.binding(), false), flags: EPHEMERAL })
        })
      )
    }
  }

  private answerer(
    d: DiscordInteraction,
    type: number,
    deferred: object
  ): (payload: object) => Promise<void> {
    let state: 'open' | 'deferred' | 'answered' = 'open'
    let deferral: Promise<unknown> = Promise.resolve()
    const timer = setTimeout(() => {
      this.deferTimers.delete(timer)
      if (state !== 'open' || this.stopped) return
      state = 'deferred'
      deferral = this.rest.interactionCallback(d.id, d.token, deferred).catch((err) => {
        recordDiagnostic({
          level: 'warn',
          tag: 'familiar',
          msg: 'discord interaction ack failed',
          data: { error: serializeError(err) }
        })
      })
    }, DEFER_AFTER_MS)
    this.deferTimers.add(timer)
    return async (payload) => {
      if (state === 'answered') throw new Error('This interaction was already answered.')
      clearTimeout(timer)
      this.deferTimers.delete(timer)
      if (state === 'open') {
        state = 'answered'
        await this.rest.interactionCallback(d.id, d.token, { type, data: payload })
        return
      }
      state = 'answered'
      await deferral

      const { flags: _flags, ...edit } = payload as { flags?: number }
      void _flags
      await this.rest.editOriginal(d.application_id, d.token, edit)
    }
  }

  /**
   * Messages typed in the paired channel and its active threads since the floor. With no floor
   * yet, it only sets one: history from before pairing isn't replayed.
   */
  private async catchUp(binding: ConnectorBinding): Promise<void> {
    const channels = [binding.channelId]
    if (binding.guildId) {
      try {
        const { threads } = await this.rest.activeThreads(binding.guildId)
        for (const t of threads) {
          this.parents.set(t.id, t.parent_id ?? null)
          if (t.parent_id === binding.channelId) channels.push(t.id)
        }
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'familiar',
          msg: 'discord catch-up could not list threads',
          data: { error: serializeError(err) }
        })
      }
    }
    for (const channel of channels) {
      if (this.stopped) return
      try {
        await this.catchUpChannel(channel)
      } catch (err) {
        recordDiagnostic({
          level: 'warn',
          tag: 'familiar',
          msg: 'discord catch-up failed',
          data: { error: serializeError(err) }
        })
      }
    }
  }

  private async catchUpChannel(channel: string): Promise<void> {
    let floor = this.lastSeen(channel)
    if (!floor) {
      const [latest] = await this.rest.listMessages(channel, { limit: 1 })
      if (latest) await this.advance(channel, latest.id)
      return
    }
    for (let page = 0; page < CATCH_UP_PAGES && !this.stopped; page++) {
      const batch = await this.rest.listMessages(channel, { after: floor, limit: CATCH_UP_PAGE })
      const ordered = batch.sort((a, b) => compareIds(a.id, b.id))
      for (const m of ordered) await this.message(m)
      if (batch.length < CATCH_UP_PAGE) return
      floor = ordered[ordered.length - 1].id
    }
  }

  private emit(event: InboundEvent): void {
    if (!this.stopped) this.onInbound?.(event)
  }

  private queue(step: () => Promise<void>): void {
    this.inbound = this.inbound.then(step).catch((err) => {
      recordDiagnostic({
        level: 'warn',
        tag: 'familiar',
        msg: 'discord inbound failed',
        data: { error: serializeError(err) }
      })
    })
  }

  private async parentOf(channelId: string): Promise<string | null> {
    if (this.parents.has(channelId)) return this.parents.get(channelId) ?? null
    try {
      const channel = await this.rest.getChannel(channelId)
      const parent = THREAD_TYPES.has(channel.type) ? (channel.parent_id ?? null) : null
      this.parents.set(channelId, parent)
      return parent
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'familiar',
        msg: "couldn't look up a discord channel, so its message may be ignored",
        data: { channelId, error: serializeError(err) }
      })
      return null
    }
  }

  private lastSeen(channelId: string): string | null {
    const known = this.seen.get(channelId) ?? this.deps.ctx.lastSeen(channelId)
    if (known) this.seen.set(channelId, known)
    return known
  }

  private async advance(
    channelId: string,
    messageId: string,
    parent?: string | null
  ): Promise<'moved' | 'old' | 'untracked'> {
    const binding = this.deps.ctx.binding()
    if (!binding) return 'untracked'
    const home = parent === undefined ? await this.parentOf(channelId) : parent
    if ((home ?? channelId) !== binding.channelId) return 'untracked'
    const prior = this.lastSeen(channelId)
    if (prior && compareIds(messageId, prior) <= 0) return 'old'
    this.seen.set(channelId, messageId)
    this.deps.ctx.markSeen(channelId, messageId)
    return 'moved'
  }

  private binding(): ConnectorBinding {
    const binding = this.deps.ctx.binding()
    if (!binding) throw new Error('Discord is not paired yet. Run /pair in your Familiar channel.')
    return binding
  }

  private async reporting<T>(work: () => Promise<T>): Promise<T> {
    try {
      const out = await work()
      this.sendError = null
      return out
    } catch (err) {
      const why = sendFailure(err)
      if (why) this.sendError = why
      throw err
    }
  }
}

const THREAD_TYPES = new Set([10, 11, 12])

function isCommand(name: string | undefined): name is CommandName {
  return (COMMAND_NAMES as readonly string[]).includes(name ?? '')
}

/** Snowflakes are 64-bit: compare as BigInt, never as text. */
function compareIds(a: string, b: string): number {
  const x = BigInt(a)
  const y = BigInt(b)
  return x === y ? 0 : x > y ? 1 : -1
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/**
 * Only the owner can be mentioned, and only when asked; `@everyone` in the text pings nobody. An
 * edit always sends `components`, so a decided approval loses its buttons.
 */
export function render(
  msg: OutboundMessage,
  binding: ConnectorBinding | null,
  editing: boolean,
  authorIcon: string | null = null
): Record<string, unknown> {
  const owner = msg.mentionOwner && binding ? binding.ownerUserId : null
  const body = bodyOf(msg)
  const actions = (msg.actions ?? []).slice(0, 5)
  const prose = msg.prose ?? []

  const speaker = msg.speaker
    ? [
        {
          author: { name: msg.speaker.name, ...(authorIcon && { icon_url: authorIcon }) },
          description: clip(body, EMBED_LIMIT)
        }
      ]
    : []
  const embeds = [...speaker, ...prose.map((description) => ({ description }))]
  const content = msg.speaker ? (owner ? `<@${owner}>` : '') : body
  return {
    content: clip(owner && !msg.speaker ? `<@${owner}> ${content}` : content, MESSAGE_LIMIT),
    allowed_mentions: { parse: [], users: owner ? [owner] : [] },

    ...((embeds.length > 0 || editing) && { embeds }),
    ...((actions.length || editing) && {
      components: actions.length
        ? [
            {
              type: 1,
              components: actions.map((a) => ({
                type: 2,
                style: BUTTON_STYLE[a.style],
                label: clip(a.label, BUTTON_LABEL_LIMIT),
                custom_id: a.id
              }))
            }
          ]
        : []
    })
  }
}

export function renderAs(msg: OutboundMessage, speaker: ConnectorSpeaker): Record<string, unknown> {
  const prose = msg.prose ?? []
  return {
    content: clip(bodyOf(msg), MESSAGE_LIMIT),
    username: clip(speaker.name, WEBHOOK_NAME_LIMIT),
    allowed_mentions: { parse: [] },
    ...(prose.length > 0 && { embeds: prose.map((description) => ({ description })) })
  }
}

function bodyOf(msg: OutboundMessage): string {
  return [...(msg.title ? [`**${msg.title}**`] : []), ...msg.lines].join('\n')
}

const EMBED_LIMIT = 4096

const WEBHOOK_REFUSED =
  "**Familiars can't post as themselves here yet.** The bot needs **Manage Webhooks** in this channel: grant it in the channel's permissions, or invite the bot again from Kleron's Settings → Familiars → Chat app. Until then each Familiar posts through the bot, with its name on the message."

function sendFailure(err: unknown): string | null {
  if (isHttpError(err, 401)) {
    return 'Discord refused the bot token. Paste a fresh one in Settings → Familiars → Chat app.'
  }
  if (isHttpError(err, 403)) {
    return "The bot can't post in the paired channel any more. Give it View Channel, Send Messages and Create Public Threads there."
  }
  if (isHttpError(err, 404) && err.code === 10003) {
    return 'The paired Discord channel is gone. Pair a channel again.'
  }
  return null
}
