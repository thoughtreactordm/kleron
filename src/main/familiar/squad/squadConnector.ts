// familiar/squad/squadConnector.ts — the squad's side of the chat app
// (spec-familiar-squad §8, R20, U30, U31). Each open ask is posted once, from
// the bot with its Familiar as the embed author, and with Needs you's buttons
// when `familiar.connector.answerAsks` is on. A button press answers through
// the same calls as the Hub's Needs you, and the message then says who answered
// it and where, also when the answer came from the Hub. Familiars post as
// themselves through `say`. Electron-free: the hub and the answers come in.

import {
  askEventOn,
  type FamiliarId,
  type SquadAskRecord,
  type SquadEventSwitches,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import {
  addressOf,
  familiarNamed,
  type SquadRouteOutcome
} from '../../../shared/familiar/squadThread'
import type { ConnectorHub } from '../connectors/hub'
import { clock, escapeText, fit, formatText, splitProse } from '../connectors/render'
import type {
  ConnectorAction,
  ConnectorBinding,
  ConnectorSpeaker,
  InboundEvent,
  OutboundMessage,
  SpeakerAvatar
} from '../connectors/types'
import type { SquadStore } from './SquadStore'
import { askLabel } from './squadStatus'

/** How long ask changes wait to be posted together: a click moves several rows at once. */
export const SYNC_DEBOUNCE_MS = 300

/** Button ids: `ask:<askId>:<verb>` or `ask:<askId>:pick:<familiar>`. */
const ACTION_PREFIX = 'ask:'

type Verb = 'do' | 'dismiss' | 'todo' | 'pick'

export interface SquadConnectorDeps {
  hub: Pick<ConnectorHub, 'post' | 'live' | 'editSent'>
  store: Pick<SquadStore, 'getAsk' | 'listAsks' | 'getJob' | 'connector'>
  squad: () => SquadSnapshot
  /** A Familiar's avatar render, once the window has drawn it. */
  avatar: (familiar: FamiliarId) => SpeakerAvatar | undefined
  settings: () => {
    /** The squad's event set (`familiar.notify.*`): which asks post. */
    events: SquadEventSwitches
    /** `familiar.connector.answerAsks`. */
    answerAsks: boolean
  }
  /** Needs you's own answers (squadMain's `squad:*` handlers). */
  answer: {
    act(askId: string, action: 'do' | 'dismiss'): Promise<unknown>
    route(askId: string, familiar: FamiliarId): unknown
    toTodo(jobId: string): unknown
  }
  /** Who a route ask's card went to, once it's answered. */
  routedTo?: (askId: string) => FamiliarId | null
  /**
   * `@name …` from the chat app, to that Familiar's Hub thread (U33): the
   * window delivers it the way the Hub's `!name` does, and mirrors the reply.
   */
  deliver?: (text: string, familiar: FamiliarId) => Promise<SquadRouteOutcome>
  now?: () => number
}

export class SquadConnector {
  /** Asks answered from the chat app this session: their message says so. */
  private readonly fromChat = new Map<string, string>()
  private queue: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(private readonly deps: SquadConnectorDeps) {}

  /** The switched-on Familiars, as the chat app shows them. */
  speakers(): ConnectorSpeaker[] {
    return this.deps
      .squad()
      .familiars.filter((f) => f.on)
      .map((f) => this.speakerOf(f.id))
      .filter((s): s is ConnectorSpeaker => !!s)
  }

  /** Post as a Familiar, through its webhook (U30). Null when the chat app isn't live. */
  say(familiar: FamiliarId, text: string): Promise<unknown> {
    const speaker = this.speakerOf(familiar)
    if (!speaker || !this.deps.hub.live()) return Promise.resolve(null)
    return this.deps.hub.post({ title: '', lines: [], prose: [formatText(text)], speaker })
  }

  /**
   * A Familiar's reply to a message from the chat app, posted back as it
   * (U33): a long one goes as several messages, split on paragraphs.
   */
  async mirror(familiar: FamiliarId, text: string): Promise<void> {
    const speaker = this.speakerOf(familiar)
    if (!speaker) return
    for (const block of splitProse(text)) {
      if (this.disposed || !this.deps.hub.live()) return
      await this.deps.hub.post({ title: '', lines: [], prose: [block], speaker })
    }
  }

  /** Post and settle asks soon: called on every squad change. */
  syncSoon(): void {
    if (this.disposed || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.sync()
    }, SYNC_DEBOUNCE_MS)
  }

  /**
   * Bring the channel up to date, one pass at a time: each answered ask's
   * message says who answered it, and each open ask raised since pairing is
   * posted once. Never rejects.
   */
  sync(): Promise<void> {
    this.queue = this.queue
      .then(() => this.syncNow())
      .catch((err) => console.warn('[squad] chat app sync failed:', errorText(err)))
    return this.queue
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private async syncNow(): Promise<void> {
    const binding = this.deps.hub.live()
    if (!binding || this.disposed) return
    const { connector } = this.deps.store
    for (const ref of connector.unsettledAskRefs(binding.provider)) {
      const rec = this.deps.store.getAsk(ref.itemId)
      if (rec?.state === 'open') continue
      // A message deleted in the chat app can't be edited; don't try it forever.
      if (rec) await this.deps.hub.editSent(ref, this.outcome(rec))
      connector.settleAskRefs(binding.provider, ref.itemId, this.now())
    }
    const { events } = this.deps.settings()
    for (const rec of this.deps.store.listAsks(['open'])) {
      if (this.disposed || !this.deps.hub.live()) return
      if (!askEventOn(rec.ask.kind, events)) continue
      // Pairing doesn't replay what was already waiting: Needs you has it.
      if (rec.createdAt < binding.pairedAt) continue
      if (connector.latestConnectorRef(binding.provider, 'ask', rec.id)) continue
      const ref = await this.deps.hub.post(this.message(rec, binding))
      if (!ref) return
      connector.addConnectorRef({
        provider: ref.provider,
        kind: 'ask',
        itemId: rec.id,
        channelId: ref.channelId,
        messageId: ref.messageId,
        threadId: ref.threadId ?? null,
        createdAt: this.now()
      })
    }
  }

  // ── Buttons ─────────────────────────────────────────────────────────────────

  /**
   * An inbound event that passed the hub's owner check. `@name …` goes to that
   * Familiar's thread, buttons on an ask answer it, and the squad's slash
   * commands aren't wired yet, so they say so.
   */
  async inbound(event: InboundEvent, binding: ConnectorBinding): Promise<void> {
    if (event.kind === 'text') return this.addressed(event.text)
    if (event.kind === 'command') {
      await event.reply({
        title: 'Not wired to the squad yet',
        lines: ["Answer asks with their buttons here, or message a Familiar from Kleron's Hub."]
      })
      return
    }
    if (event.kind !== 'action' || !event.actionId.startsWith(ACTION_PREFIX)) return
    const [askId, verb, arg] = event.actionId.slice(ACTION_PREFIX.length).split(':') as [
      string,
      Verb | undefined,
      string | undefined
    ]
    const rec = this.deps.store.getAsk(askId)
    if (!rec) {
      await event.ack({ title: 'That ask is gone', lines: ['It was cleared in Kleron.'] })
      return
    }
    if (rec.state !== 'open') {
      await event.ack(this.outcome(rec))
      this.settle(binding, askId)
      return
    }
    if (!this.deps.settings().answerAsks) {
      await event.ack(this.message(rec, binding, ANSWER_OFF, false))
      return
    }
    this.fromChat.set(askId, event.userId)
    try {
      await this.run(rec, verb, arg)
    } catch (err) {
      // surfaced: acked back to the chat app as "Couldn't do that"
      this.fromChat.delete(askId)
      const fresh = this.deps.store.getAsk(askId) ?? rec
      await event.ack(this.message(fresh, binding, `Couldn't do that: ${errorText(err)}`))
      return
    }
    const done = this.deps.store.getAsk(askId) ?? rec
    await event.ack(done.state === 'open' ? this.message(done, binding) : this.outcome(done))
    if (done.state !== 'open') this.settle(binding, askId)
  }

  // ── Messages to a Familiar (U33) ────────────────────────────────────────────

  /**
   * `@name …` or `!name …`: to that Familiar's thread, whose reply the window
   * mirrors back. Text that names no one is the owner's own chatter and left
   * alone; a name that isn't a switched-on Familiar gets the list of those.
   */
  private async addressed(text: string): Promise<void> {
    const address = addressOf(text, '@!')
    if (!address || NOT_NAMES.has(address.name)) return
    const on = this.deps.squad().familiars.filter((f) => f.on)
    const familiar = familiarNamed(address.name, on)
    if (!familiar) {
      const names = on.map((f) => escapeText(f.name))
      await this.deps.hub.post({
        title: `No Familiar here is called ${escapeText(address.name)}`,
        lines: [
          names.length
            ? `Switched on: ${names.join(', ')}. Write @name and your message.`
            : "None are switched on. Switch one on in Kleron's Settings → Squad."
        ]
      })
      return
    }
    if (!address.text) {
      await this.deps.hub.post({
        title: `What should ${escapeText(familiar.name)} hear?`,
        lines: [`Write your message after the name: @${escapeText(familiar.id)} what's stuck?`]
      })
      return
    }
    if (!this.deps.deliver) return
    const outcome = await this.deps
      .deliver(address.text, familiar.id)
      .catch((err): SquadRouteOutcome => ({ error: errorText(err) }))
    if ('error' in outcome) {
      await this.deps.hub.post({
        title: `Couldn't reach ${escapeText(familiar.name)}`,
        lines: [escapeText(outcome.error)]
      })
    } else if ('steered' in outcome && outcome.steered) {
      // A running job hears it instead of the thread (U15): its reply is in the job chat.
      await this.say(familiar.id, `Passed to my running job, *${outcome.steered.title}*.`)
    }
  }

  private async run(
    rec: SquadAskRecord,
    verb: Verb | undefined,
    arg: string | undefined
  ): Promise<unknown> {
    if (verb === 'do' || verb === 'dismiss') return this.deps.answer.act(rec.id, verb)
    if (verb === 'pick' && arg && rec.ask.kind === 'route') {
      return this.deps.answer.route(rec.id, arg)
    }
    if (verb === 'todo' && rec.ask.kind === 'stuck') return this.deps.answer.toTodo(rec.ask.jobId)
    throw new Error("Kleron doesn't know that button. Answer it in the Hub's Needs you.")
  }

  private settle(binding: ConnectorBinding, askId: string): void {
    this.deps.store.connector.settleAskRefs(binding.provider, askId, this.now())
  }

  // ── Messages ────────────────────────────────────────────────────────────────

  /** An open ask: what it asks, and its buttons (or where to answer it). */
  private message(
    rec: SquadAskRecord,
    binding: ConnectorBinding,
    note?: string,
    buttons = this.deps.settings().answerAsks
  ): OutboundMessage {
    const lines = [...this.detail(rec), ...(note ? [escapeText(note)] : [])]
    if (!buttons && !note) lines.push(ANSWER_IN_KLERON)
    return fit({
      ...this.base(rec),
      lines,
      ...(buttons && { actions: this.actions(rec) }),
      mentionOwner: !note && rec.createdAt >= binding.pairedAt
    })
  }

  /** An answered ask: what it asked, and who answered it, where and when. */
  private outcome(rec: SquadAskRecord): OutboundMessage {
    const who = this.fromChat.get(rec.id)
    const where = who ? `by <@${who}> from Discord` : 'by you in Kleron'
    const at = clock(rec.resolvedAt ?? this.now())
    return fit({
      ...this.base(rec),
      lines: [...this.detail(rec), `**${this.verdict(rec)}** ${where}, ${at}.`]
    })
  }

  private base(rec: SquadAskRecord): Pick<OutboundMessage, 'title' | 'speaker' | 'prose'> {
    const speaker = rec.familiar ? this.speakerOf(rec.familiar) : undefined
    const quote = quoteOf(rec)
    return {
      title: escapeText(askLabel(rec.ask)),
      ...(speaker && { speaker }),
      ...(quote && { prose: [formatText(quote)] })
    }
  }

  /** The lines under the title: where it goes, what it names, and the job it came from. */
  private detail(rec: SquadAskRecord): string[] {
    const a = rec.ask
    const job = 'jobId' in a ? this.deps.store.getJob(a.jobId) : null
    const lines: string[] = []
    if (a.kind === 'delete') lines.push(`Would delete ${escapeText(a.target)}`)
    if (a.kind === 'spend' && a.usd != null) lines.push(`About $${a.usd.toFixed(2)}`)
    if (a.kind === 'handoff') lines.push(`From ${escapeText(a.from)}`)
    if (job) lines.push(`Job: ${escapeText(job.title)}`)
    if (rec.error && rec.state === 'open') lines.push(`Last try failed: ${escapeText(rec.error)}`)
    return lines
  }

  /** Needs you's buttons for each kind (HubSquadAsk.vue), less what needs the desktop. */
  private actions(rec: SquadAskRecord): ConnectorAction[] {
    const a = rec.ask
    const id = (verb: string): string => `${ACTION_PREFIX}${rec.id}:${verb}`
    const dismiss = (label = 'Dismiss'): ConnectorAction => ({
      id: id('dismiss'),
      label,
      style: 'secondary'
    })
    switch (a.kind) {
      case 'route':
        return a.options.map((f) => ({
          id: id(`pick:${f}`),
          label: this.nameOf(f),
          style: 'primary' as const
        }))
      case 'post':
        return [{ id: id('do'), label: 'Send', style: 'primary' }, dismiss()]
      case 'delete':
        return [{ id: id('do'), label: 'Delete', style: 'danger' }, dismiss('Keep')]
      case 'spend':
        return [{ id: id('do'), label: 'Allow once', style: 'primary' }, dismiss('Wait')]
      case 'stuck': {
        const job = this.deps.store.getJob(a.jobId)
        if (job?.state !== 'stuck') return [{ id: id('do'), label: 'Got it', style: 'secondary' }]
        // A hint and Take over need the desktop.
        return job.cardId
          ? [{ id: id('todo'), label: 'Move to To Do', style: 'secondary' }]
          : [{ id: id('do'), label: 'Dismiss', style: 'secondary' }]
      }
      case 'memory':
        return [
          { id: id('do'), label: a.op === 'retire' ? 'Forget it' : 'Keep it', style: 'primary' },
          dismiss()
        ]
      case 'handoff':
        return [{ id: id('do'), label: 'File it', style: 'primary' }, dismiss()]
      default:
        return [dismiss()]
    }
  }

  /** What happened, in a word or two. */
  private verdict(rec: SquadAskRecord): string {
    const a = rec.ask
    if (rec.state === 'dismissed') {
      return a.kind === 'delete' ? 'Kept' : a.kind === 'spend' ? 'Waiting' : 'Dismissed'
    }
    switch (a.kind) {
      case 'route': {
        const to = this.deps.routedTo?.(rec.id)
        return to ? `Given to ${escapeText(this.nameOf(to))}` : 'Routed'
      }
      case 'post':
        return 'Sent'
      case 'delete':
        return 'Deleted'
      case 'spend':
        return 'Allowed once'
      case 'handoff':
        return 'Filed'
      case 'memory':
        return a.op === 'retire' ? 'Forgotten' : 'Kept'
      default:
        return 'Answered'
    }
  }

  private speakerOf(familiar: FamiliarId): ConnectorSpeaker | undefined {
    const f = this.deps.squad().familiars.find((x) => x.id === familiar)
    if (!f) return undefined
    const avatar = this.deps.avatar(f.id)
    return { id: f.id, name: f.name, ...(avatar && { avatar }) }
  }

  private nameOf(familiar: FamiliarId): string {
    return this.deps.squad().familiars.find((f) => f.id === familiar)?.name ?? familiar
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}

/** A post's draft, a hand-off's body, or a memory's text: long-form, shown as an embed. */
function quoteOf(rec: SquadAskRecord): string | null {
  const a = rec.ask
  if (a.kind === 'post') return a.draft
  if (a.kind === 'handoff') return a.body
  if (a.kind === 'memory') return a.entry.body ?? null
  return null
}

/** Discord's own mentions, never a Familiar's name. */
const NOT_NAMES: ReadonlySet<string> = new Set(['everyone', 'here'])

const ANSWER_IN_KLERON = "Answer it in Kleron's Needs you."
const ANSWER_OFF =
  "Answering from Discord is off. Turn on Answer Asks in Kleron's Settings → Squad → Chat app, or answer it in Needs you."

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
