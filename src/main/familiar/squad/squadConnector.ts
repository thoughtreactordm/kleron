// The squad's side of the chat app: posts each open ask once, and answers button presses through
// the same calls as the Hub.
import { recordDiagnostic } from '../../diagnostics/record'
import { serializeError } from '@shared/diagnostics'
import {
  askEventOn,
  type FamiliarId,
  type SquadAskBulkResult,
  type SquadAskRecord,
  type SquadEventSwitches,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import {
  askItemTargetLabel,
  askSubKind,
  batchActionCopy,
  batchTitle,
  groupAsks
} from '../../../shared/familiar/squadAskBatch'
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
  ConnectorRef,
  ConnectorSpeaker,
  InboundEvent,
  OutboundMessage,
  SpeakerAvatar
} from '../connectors/types'
import type { SquadStore } from './SquadStore'
import { askLabel } from './squadStatus'

export const SYNC_DEBOUNCE_MS = 300

export const ASK_COALESCE_MS = 4_000

const BATCH_MAX_ITEMS = 10

const ACTION_PREFIX = 'ask:'

const BATCH_PREFIX = 'batch:'

type Verb = 'do' | 'dismiss' | 'todo' | 'pick'

export interface SquadConnectorDeps {
  hub: Pick<ConnectorHub, 'post' | 'live' | 'editSent'>
  store: Pick<SquadStore, 'getAsk' | 'listAsks' | 'getJob' | 'connector'>
  squad: () => SquadSnapshot

  avatar: (familiar: FamiliarId) => SpeakerAvatar | undefined
  settings: () => {
    events: SquadEventSwitches

    answerAsks: boolean
  }

  answer: {
    act(askId: string, action: 'do' | 'dismiss'): Promise<unknown>
    actMany?(askIds: string[], action: 'do' | 'dismiss'): Promise<SquadAskBulkResult>
    route(askId: string, familiar: FamiliarId): unknown
    toTodo(jobId: string): unknown
  }

  routedTo?: (askId: string) => FamiliarId | null

  deliver?: (text: string, familiar: FamiliarId) => Promise<SquadRouteOutcome>
  now?: () => number
}

export class SquadConnector {
  private readonly fromChat = new Map<string, string>()
  private queue: Promise<void> = Promise.resolve()
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private postTimer: ReturnType<typeof setTimeout> | null = null

  private readonly scheduledAskIds = new Set<string>()
  private disposed = false

  constructor(private readonly deps: SquadConnectorDeps) {}

  speakers(): ConnectorSpeaker[] {
    return this.deps
      .squad()
      .familiars.filter((f) => f.on)
      .map((f) => this.speakerOf(f.id))
      .filter((s): s is ConnectorSpeaker => !!s)
  }

  say(familiar: FamiliarId, text: string): Promise<unknown> {
    const speaker = this.speakerOf(familiar)
    if (!speaker || !this.deps.hub.live()) return Promise.resolve(null)
    return this.deps.hub.post({ title: '', lines: [], prose: [formatText(text)], speaker })
  }

  async mirror(familiar: FamiliarId, text: string): Promise<void> {
    const speaker = this.speakerOf(familiar)
    if (!speaker) return
    for (const block of splitProse(text)) {
      if (this.disposed || !this.deps.hub.live()) return
      await this.deps.hub.post({ title: '', lines: [], prose: [block], speaker })
    }
  }

  syncSoon(): void {
    if (this.disposed) return
    if (!this.settleTimer) {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null
        void this.syncSettleOnly()
      }, SYNC_DEBOUNCE_MS)
    }
    const binding = this.deps.hub.live()
    if (!binding) return
    const unposted = this.unpostedAsks(binding)
    if (!unposted.length) return
    const hasNew = unposted.some((r) => !this.scheduledAskIds.has(r.id))
    if (hasNew || !this.postTimer) {
      for (const r of unposted) this.scheduledAskIds.add(r.id)
      if (this.postTimer) clearTimeout(this.postTimer)
      this.postTimer = setTimeout(() => {
        this.postTimer = null
        this.scheduledAskIds.clear()
        void this.sync()
      }, ASK_COALESCE_MS)
    }
  }

  flushJob(jobId?: string): void {
    if (this.disposed || !this.postTimer) return
    if (jobId && this.scheduledAskIds.size > 0) {
      let belongs = false
      for (const id of this.scheduledAskIds) {
        const rec = this.deps.store.getAsk(id)
        if (rec && 'jobId' in rec.ask && rec.ask.jobId === jobId) {
          belongs = true
          break
        }
      }
      if (!belongs) return
    }
    clearTimeout(this.postTimer)
    this.postTimer = null
    this.scheduledAskIds.clear()
    void this.sync()
  }

  sync(): Promise<void> {
    if (this.postTimer) {
      clearTimeout(this.postTimer)
      this.postTimer = null
    }
    this.scheduledAskIds.clear()
    this.queue = this.queue
      .then(() => this.syncNow(true))
      .catch((err) => {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'chat app sync failed',
          data: { error: serializeError(err) }
        })
      })
    return this.queue
  }

  private syncSettleOnly(): Promise<void> {
    this.queue = this.queue
      .then(() => this.syncNow(false))
      .catch((err) => {
        recordDiagnostic({
          level: 'warn',
          tag: 'squad',
          msg: 'chat app settle failed',
          data: { error: serializeError(err) }
        })
      })
    return this.queue
  }

  dispose(): void {
    this.disposed = true
    if (this.settleTimer) clearTimeout(this.settleTimer)
    if (this.postTimer) clearTimeout(this.postTimer)
    this.settleTimer = null
    this.postTimer = null
    this.scheduledAskIds.clear()
  }

  private unpostedAsks(binding: ConnectorBinding): SquadAskRecord[] {
    const { events } = this.deps.settings()
    const { connector } = this.deps.store
    return this.deps.store.listAsks(['open']).filter(
      (rec) =>
        askEventOn(rec.ask.kind, events) &&
        // Pairing doesn't replay what was already waiting: Needs you has it.
        rec.createdAt >= binding.pairedAt &&
        !connector.latestConnectorRef(binding.provider, 'ask', rec.id)
    )
  }

  private async syncNow(postNew: boolean): Promise<void> {
    const binding = this.deps.hub.live()
    if (!binding || this.disposed) return
    await this.settleMessages(binding)
    if (!postNew || this.disposed || !this.deps.hub.live()) return
    await this.postNewAsks(binding)
  }

  private async settleMessages(binding: ConnectorBinding): Promise<void> {
    const { connector } = this.deps.store
    const byMessage = new Map<string, ConnectorRef[]>()
    for (const ref of connector.unsettledAskRefs(binding.provider)) {
      const list = byMessage.get(ref.messageId) ?? []
      list.push(ref)
      byMessage.set(ref.messageId, list)
    }
    for (const [messageId, unsettled] of byMessage) {
      if (this.disposed || !this.deps.hub.live()) return
      const allRefs = connector.askRefsForMessage(binding.provider, messageId)
      if (allRefs.length <= 1) {
        const ref = unsettled[0]
        const rec = this.deps.store.getAsk(ref.itemId)
        if (rec?.state === 'open') continue

        // A message deleted in the chat app can't be edited; don't try it forever.
        if (rec) await this.deps.hub.editSent(ref, this.outcome(rec))
        connector.settleAskRefs(binding.provider, ref.itemId, this.now())
        continue
      }

      const changed = unsettled.filter(
        (ref) => this.deps.store.getAsk(ref.itemId)?.state !== 'open'
      )
      if (!changed.length) continue
      const allRecs = allRefs
        .map((r) => this.deps.store.getAsk(r.itemId))
        .filter((r): r is SquadAskRecord => !!r)
      const openRecs = allRecs.filter((r) => r.state === 'open')
      const primaryRef = allRefs[0]
      if (openRecs.length === 0) {
        if (allRecs.length > 0) {
          await this.deps.hub.editSent(primaryRef, this.batchOutcome(allRecs))
        }
        for (const ref of unsettled) {
          connector.settleAskRefs(binding.provider, ref.itemId, this.now())
        }
      } else {
        await this.deps.hub.editSent(
          primaryRef,
          this.batchMessage(openRecs, allRecs, binding, primaryRef.itemId)
        )
        for (const ref of changed) {
          connector.settleAskRefs(binding.provider, ref.itemId, this.now())
        }
      }
    }
  }

  private async postNewAsks(binding: ConnectorBinding): Promise<void> {
    const { connector } = this.deps.store
    const unposted = this.unpostedAsks(binding)
    if (!unposted.length) return
    const grouped = groupAsks(unposted, (rec) => ({
      familiar: rec.familiar,
      ask: rec.ask,
      jobState: 'jobId' in rec.ask ? this.deps.store.getJob(rec.ask.jobId)?.state : null
    }))
    for (const entry of grouped) {
      if (this.disposed || !this.deps.hub.live()) return
      if (entry.kind === 'single') {
        const rec = entry.item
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
        continue
      }
      const batchId = entry.items[0].id
      const ref = await this.deps.hub.post(
        this.batchMessage(entry.items, entry.items, binding, batchId)
      )
      if (!ref) return
      const at = this.now()
      for (const rec of entry.items) {
        connector.addConnectorRef({
          provider: ref.provider,
          kind: 'ask',
          itemId: rec.id,
          channelId: ref.channelId,
          messageId: ref.messageId,
          threadId: ref.threadId ?? null,
          createdAt: at
        })
      }
    }
  }

  async inbound(event: InboundEvent, binding: ConnectorBinding): Promise<void> {
    if (event.kind === 'text') return this.addressed(event.text)
    if (event.kind === 'command') {
      await event.reply({
        title: 'Not wired to Familiars yet',
        lines: ["Answer asks with their buttons here, or message a Familiar from Kleron's Hub."]
      })
      return
    }
    if (event.kind !== 'action') return
    if (event.actionId.startsWith(BATCH_PREFIX)) {
      return this.inboundBatch(event, binding)
    }
    if (!event.actionId.startsWith(ACTION_PREFIX)) return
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
      this.fromChat.delete(askId)
      const fresh = this.deps.store.getAsk(askId) ?? rec
      await event.ack(this.message(fresh, binding, `Couldn't do that: ${errorText(err)}`))
      return
    }
    const done = this.deps.store.getAsk(askId) ?? rec
    await event.ack(done.state === 'open' ? this.message(done, binding) : this.outcome(done))
    if (done.state !== 'open') this.settle(binding, askId)
  }

  private async inboundBatch(
    event: Extract<InboundEvent, { kind: 'action' }>,
    binding: ConnectorBinding
  ): Promise<void> {
    const [batchId, verb] = event.actionId.slice(BATCH_PREFIX.length).split(':') as [
      string,
      string | undefined
    ]
    const { connector } = this.deps.store
    let refs = connector.askRefsForMessage(binding.provider, event.ref.messageId)
    if (!refs.length && batchId) {
      const anchor = connector.latestConnectorRef(binding.provider, 'ask', batchId)
      if (anchor) refs = connector.askRefsForMessage(binding.provider, anchor.messageId)
    }
    const allRecs = refs
      .map((r) => this.deps.store.getAsk(r.itemId))
      .filter((r): r is SquadAskRecord => !!r)
    if (!allRecs.length) {
      await event.ack({ title: 'Those asks are gone', lines: ['They were cleared in Kleron.'] })
      return
    }
    const openRecs = allRecs.filter((r) => r.state === 'open')
    if (!openRecs.length) {
      await event.ack(this.batchOutcome(allRecs))
      for (const ref of refs) this.settle(binding, ref.itemId)
      return
    }
    if (!this.deps.settings().answerAsks) {
      await event.ack(this.batchMessage(openRecs, allRecs, binding, batchId, ANSWER_OFF, false))
      return
    }
    if (verb !== 'do' && verb !== 'dismiss') {
      await event.ack(
        this.batchMessage(
          openRecs,
          allRecs,
          binding,
          batchId,
          "Kleron doesn't know that button. Answer it in the Hub's Needs you."
        )
      )
      return
    }
    const openIds = openRecs.map((r) => r.id)
    for (const id of openIds) this.fromChat.set(id, event.userId)
    const result = await this.actMany(openIds, verb)
    for (const f of result.failed) this.fromChat.delete(f.id)

    const freshAll = refs
      .map((r) => this.deps.store.getAsk(r.itemId))
      .filter((r): r is SquadAskRecord => !!r)
    const freshOpen = freshAll.filter((r) => r.state === 'open')
    for (const rec of freshAll) {
      if (rec.state !== 'open') this.settle(binding, rec.id)
    }
    if (!freshOpen.length) {
      await event.ack(this.batchOutcome(freshAll))
      return
    }
    const note = result.failed.length
      ? `${result.failed.length} failed: ${result.failed[0].error}`
      : undefined
    await event.ack(this.batchMessage(freshOpen, freshAll, binding, batchId, note))
  }

  private async actMany(ids: string[], action: 'do' | 'dismiss'): Promise<SquadAskBulkResult> {
    if (this.deps.answer.actMany) return this.deps.answer.actMany(ids, action)
    const succeeded: string[] = []
    const failed: { id: string; error: string }[] = []
    for (const id of ids) {
      try {
        await this.deps.answer.act(id, action)
        succeeded.push(id)
      } catch (err) {
        failed.push({ id, error: errorText(err) })
      }
    }
    return { succeeded, failed }
  }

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
            : "None are switched on. Switch one on in Kleron's Settings → Familiars."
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
      // A running job hears it instead of the thread: its reply is in the job chat.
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

  private outcome(rec: SquadAskRecord): OutboundMessage {
    const who = this.fromChat.get(rec.id)
    const where = who ? `by <@${who}> from Discord` : 'by you in Kleron'
    const at = clock(rec.resolvedAt ?? this.now())
    return fit({
      ...this.base(rec),
      lines: [...this.detail(rec), `**${this.verdict(rec)}** ${where}, ${at}.`]
    })
  }

  private batchMessage(
    openRecs: readonly SquadAskRecord[],
    allRecs: readonly SquadAskRecord[],
    binding: ConnectorBinding,
    batchId: string,
    note?: string,
    buttons = this.deps.settings().answerAsks
  ): OutboundMessage {
    const first = openRecs[0] ?? allRecs[0]
    const subKind = askSubKind(first.ask)
    const speaker = first.familiar ? this.speakerOf(first.familiar) : undefined
    const job = 'jobId' in first.ask ? this.deps.store.getJob(first.ask.jobId) : null
    const resolvedCount = allRecs.length - openRecs.length
    const lines: string[] = openRecs
      .slice(0, BATCH_MAX_ITEMS)
      .map((r) => `• ${escapeText(askItemTargetLabel(r.ask))}`)
    if (openRecs.length > BATCH_MAX_ITEMS) {
      lines.push(
        `...and ${openRecs.length - BATCH_MAX_ITEMS} more (open Kleron to pick individually)`
      )
    }
    if (resolvedCount > 0) {
      lines.push(`${resolvedCount} of ${allRecs.length} already handled.`)
    }
    if (job) lines.push(`Job: ${escapeText(job.title)}`)
    if (note) {
      lines.push(escapeText(note))
    } else {
      const firstErr = openRecs.find((r) => r.error)?.error
      if (firstErr) lines.push(`Last try failed: ${escapeText(firstErr)}`)
    }
    if (!buttons && !note) lines.push(ANSWER_IN_KLERON)
    const copy = batchActionCopy(first.ask.kind, subKind)
    const actions: ConnectorAction[] = [
      {
        id: `${BATCH_PREFIX}${batchId}:do`,
        label: copy.doAll(openRecs.length),
        style:
          copy.doColor === 'error' ? 'danger' : copy.doColor === 'neutral' ? 'secondary' : 'primary'
      },
      {
        id: `${BATCH_PREFIX}${batchId}:dismiss`,
        label: copy.dismissAll,
        style: 'secondary'
      }
    ]
    return fit({
      title: escapeText(batchTitle(first.ask.kind, subKind, openRecs.length)),
      ...(speaker && { speaker }),
      lines,
      ...(buttons && { actions }),

      // Only ping the owner on the initial batch post, never on edits/errors.
      mentionOwner:
        !note && resolvedCount === 0 && openRecs.some((r) => r.createdAt >= binding.pairedAt)
    })
  }

  private batchOutcome(allRecs: readonly SquadAskRecord[]): OutboundMessage {
    const first = allRecs[0]
    const subKind = askSubKind(first.ask)
    const speaker = first.familiar ? this.speakerOf(first.familiar) : undefined
    const job = 'jobId' in first.ask ? this.deps.store.getJob(first.ask.jobId) : null
    const copy = batchActionCopy(first.ask.kind, subKind)
    const doneCount = allRecs.filter((r) => r.state === 'done').length
    const dismissedCount = allRecs.filter((r) => r.state === 'dismissed').length
    const verdict =
      dismissedCount === 0
        ? `${copy.doneVerb} ${doneCount}`
        : doneCount === 0
          ? `${copy.dismissVerb} ${dismissedCount}`
          : `${doneCount} ${copy.doneVerb.toLowerCase()}, ${dismissedCount} ${copy.dismissVerb.toLowerCase()}`
    const chatUsers = new Set(
      allRecs.map((r) => this.fromChat.get(r.id)).filter((u): u is string => !!u)
    )
    const allFromChat = allRecs.every((r) => this.fromChat.has(r.id))
    const where =
      allFromChat && chatUsers.size === 1
        ? `by <@${[...chatUsers][0]}> from Discord`
        : chatUsers.size > 0
          ? 'in Discord and Kleron'
          : 'by you in Kleron'
    const resolvedAt = Math.max(...allRecs.map((r) => r.resolvedAt ?? 0)) || this.now()
    const lines: string[] = allRecs
      .slice(0, BATCH_MAX_ITEMS)
      .map((r) => `• ${escapeText(askItemTargetLabel(r.ask))}`)
    if (allRecs.length > BATCH_MAX_ITEMS) {
      lines.push(`...and ${allRecs.length - BATCH_MAX_ITEMS} more`)
    }
    if (job) lines.push(`Job: ${escapeText(job.title)}`)
    lines.push(`**${verdict}** ${where}, ${clock(resolvedAt)}.`)
    return fit({
      title: escapeText(batchTitle(first.ask.kind, subKind, allRecs.length)),
      ...(speaker && { speaker }),
      lines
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

        return job.cardId
          ? [{ id: id('todo'), label: 'Move to To Do', style: 'secondary' }]
          : [{ id: id('do'), label: 'Dismiss', style: 'secondary' }]
      }
      case 'doc-edit':
        return [
          {
            id: id('do'),
            label: a.target === 'you' ? 'Update About you' : 'Apply to playbook',
            style: 'primary'
          },
          dismiss()
        ]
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
      case 'doc-edit':
        return 'Applied'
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

function quoteOf(rec: SquadAskRecord): string | null {
  const a = rec.ask
  if (a.kind === 'post') return a.draft
  if (a.kind === 'handoff') return a.body
  if (a.kind === 'doc-edit') {
    const lines: string[] = []
    if (a.before) lines.push(...a.before.split('\n').map((l) => `- ${l}`))
    if (a.after) lines.push(...a.after.split('\n').map((l) => `+ ${l}`))
    return lines.length ? `\`\`\`diff\n${lines.join('\n')}\n\`\`\`` : null
  }
  if (a.kind === 'memory') return a.entry.body ?? null
  return null
}

const NOT_NAMES: ReadonlySet<string> = new Set(['everyone', 'here'])

const ANSWER_IN_KLERON = "Answer it in Kleron's Needs you."
const ANSWER_OFF =
  "Answering from Discord is off. Turn on Answer Asks in Kleron's Settings → Familiars → Chat app, or answer it in Needs you."

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
