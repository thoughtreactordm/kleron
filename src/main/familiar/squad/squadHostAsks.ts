// familiar/squad/squadHostAsks.ts — the SquadHost's ask and hand-back flow
// (spec-familiar-squad §6.2, R13, R14, R32–R34): a job files an ask into Needs
// you and carries on; your click runs its action from the host. Cross-domain
// hand-offs file a card into Agent To Do, or past the depth wait for your OK
// as an ask. Electron-free.

import {
  HANDOFF_MAX_DEPTH,
  type CardHandoff,
  type Familiar,
  type FamiliarId,
  type Job,
  type SquadAsk,
  type SquadAskBulkResult,
  type SquadAskRecord,
  type SquadAskState
} from '../../../shared/familiar/squad'
import type { SquadAskView } from '../../../shared/familiar/squadThread'
import type { JobOrigin } from './jobBrief'
import { parseDeleteTarget, parsePostTarget, type DeleteTarget } from './squadAsks'
import type { SquadAllowance } from './squadAllowance'
import { askViews } from './squadStatus'
import {
  jobProgress,
  ulid,
  type AskAction,
  type HandoffInput,
  type HandoffOutcome,
  type HostCore,
  type JobAskInput
} from './squadHostTypes'

/** Canonical identity of a delete target so `branch origin/x` and `branch x` dedupe together. */
function canonicalDeleteKey(target: string): string {
  const parsed = parseDeleteTarget(target)
  if ('error' in parsed) return target.trim()
  return deleteKeyOf(parsed)
}

function deleteKeyOf(target: DeleteTarget): string {
  switch (target.kind) {
    case 'branch':
      return `branch:${target.name}`
    case 'card':
      return `card:${target.id}`
    case 'doc':
      return `doc:${target.name}`
    case 'file':
      return `file:${target.path}`
  }
}

/** An ask read from a job's input, or a throw that says what it lacks. */
function askOf(jobId: string, input: JobAskInput): SquadAsk {
  const need = (text: string | undefined, what: string): string => {
    const t = text?.trim()
    if (!t) throw new Error(`A ${input.kind} ask needs ${what}.`)
    return t
  }
  switch (input.kind) {
    case 'post':
      return {
        kind: 'post',
        jobId,
        target: need(input.target, 'a target'),
        draft: need(input.draft, 'the draft to post')
      }
    case 'delete': {
      const target = need(input.target, 'a target')
      const parsed = parseDeleteTarget(target)
      if ('error' in parsed) throw new Error(parsed.error)
      return { kind: 'delete', jobId, what: need(input.what, 'what would go'), target }
    }
    case 'spend':
      return {
        kind: 'spend',
        jobId,
        why: need(input.why, 'why'),
        ...(typeof input.usd === 'number' && input.usd >= 0 ? { usd: input.usd } : {})
      }
    case 'stuck':
      return { kind: 'stuck', jobId, note: need(input.note, 'a note') }
  }
}

export class SquadAskFlow {
  constructor(
    private readonly core: HostCore,
    private readonly allowance: SquadAllowance
  ) {}

  private get deps(): HostCore['deps'] {
    return this.core.deps
  }

  /** Asks in `states`, oldest first: the open ones by default. */
  asks(states: readonly SquadAskState[] = ['open']): SquadAskRecord[] {
    return this.deps.store.listAsks(states)
  }

  /** The open asks as Needs you lists them (R23, U2). */
  views(familiars: readonly Familiar[]): SquadAskView[] {
    return askViews({ familiars, jobs: this.deps.store.listJobs(), asks: this.asks() })
  }

  /**
   * Record an ask in Needs you. With its job, the Familiar's thread hears of
   * it (`onAsk`, R25).
   */
  record(rec: SquadAskRecord, job?: Job): void {
    this.deps.store.insertAsk(rec)
    this.deps.onChange?.()
    if (!job) return
    try {
      this.deps.onAsk?.(rec, job)
    } catch (err) {
      console.warn(`[squad] reporting ask ${rec.id} failed:`, err)
    }
  }

  /** A fresh open ask record. */
  open(
    ask: SquadAsk,
    job: Pick<Job, 'familiar'>,
    raisedBy: SquadAskRecord['raisedBy']
  ): SquadAskRecord {
    return {
      id: ulid(),
      ask,
      familiar: job.familiar,
      raisedBy,
      state: 'open',
      createdAt: this.core.now()
    }
  }

  /**
   * Look up an existing open ask matching `ask` to avoid duplicate rows (SH8, FP5):
   * - `delete`: same `(spaceId, canonicalTarget)`
   * - `handoff`: same `(spaceId, title)`
   * - `doc-edit`: same `(familiar, target, op, section ?? '', content.trim())`
   */
  private findOpenDuplicate(
    ask: SquadAsk,
    spaceId?: string,
    openAsks?: readonly SquadAskRecord[],
    familiar?: FamiliarId
  ): SquadAskRecord | null {
    if (ask.kind !== 'delete' && ask.kind !== 'handoff' && ask.kind !== 'doc-edit') return null
    const open = openAsks ?? this.deps.store.listAsks(['open'])
    const spaceOf = (rec: SquadAskRecord): string | undefined =>
      'jobId' in rec.ask ? this.deps.store.getJob(rec.ask.jobId)?.spaceId : undefined
    if (ask.kind === 'delete') {
      const targetKey = canonicalDeleteKey(ask.target)
      return (
        open.find(
          (rec) =>
            rec.ask.kind === 'delete' &&
            spaceOf(rec) === spaceId &&
            canonicalDeleteKey(rec.ask.target) === targetKey
        ) ?? null
      )
    }
    if (ask.kind === 'handoff') {
      const title = ask.title.trim()
      return (
        open.find(
          (rec) =>
            rec.ask.kind === 'handoff' && spaceOf(rec) === spaceId && rec.ask.title.trim() === title
        ) ?? null
      )
    }
    const section = ask.section?.trim() ?? ''
    const content = ask.content.trim()
    return (
      open.find(
        (rec) =>
          rec.familiar === (familiar ?? null) &&
          rec.ask.kind === 'doc-edit' &&
          rec.ask.target === ask.target &&
          rec.ask.op === ask.op &&
          (rec.ask.section?.trim() ?? '') === section &&
          rec.ask.content.trim() === content
      ) ?? null
    )
  }

  /**
   * File a hand-back from `jobId`. It lands in Needs you, and the job carries on
   * (R13). Throws with what to fix when the ask can't be read. Deduplicates
   * open `delete` asks on `(spaceId, target)` (SH8).
   */
  fileAsk(
    jobId: string,
    input: JobAskInput,
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord {
    const job = this.core.jobOf(jobId)
    const ask = askOf(jobId, input)
    const existing = this.findOpenDuplicate(ask, job.spaceId)
    if (existing) return existing
    const rec = this.open(ask, job, raisedBy)
    this.record(rec, job)
    return rec
  }

  /**
   * File multiple asks from `jobId` atomically: validates every input before
   * inserting, deduplicates against open asks (and within this call), and emits
   * a single `onChange()` when any new row is inserted (SH8).
   */
  fileAsks(
    jobId: string,
    inputs: readonly JobAskInput[],
    raisedBy: SquadAskRecord['raisedBy'] = 'job'
  ): SquadAskRecord[] {
    const job = this.core.jobOf(jobId)
    if (!inputs.length) throw new Error('At least one ask is required.')
    const parsed = inputs.map((input) => askOf(jobId, input))
    const open = this.deps.store.listAsks(['open'])
    const results: SquadAskRecord[] = []
    const created: SquadAskRecord[] = []
    for (const ask of parsed) {
      const existing = this.findOpenDuplicate(ask, job.spaceId, open)
      if (existing) {
        results.push(existing)
        continue
      }
      const rec = this.open(ask, job, raisedBy)
      this.deps.store.insertAsk(rec)
      open.push(rec)
      created.push(rec)
      results.push(rec)
    }
    if (created.length) {
      this.deps.onChange?.()
      for (const rec of created) {
        try {
          this.deps.onAsk?.(rec, job)
        } catch (err) {
          console.warn(`[squad] reporting ask ${rec.id} failed:`, err)
        }
      }
    }
    return results
  }

  /**
   * File a `doc-edit` ask (FP5 §7.2), deduplicating open asks on
   * `(familiar, target, op, section ?? '', content.trim())`.
   */
  fileDocEditAsk(
    ask: Extract<SquadAsk, { kind: 'doc-edit' }>,
    familiar: FamiliarId,
    job?: Job
  ): SquadAskRecord {
    const existing = this.findOpenDuplicate(ask, undefined, undefined, familiar)
    if (existing) return existing
    const rec = this.open(ask, { familiar }, 'job')
    this.record(rec, job)
    return rec
  }

  /** Close the job's open asks of `kind`, all of them or only those `raisedBy`. */
  closeOpen(jobId: string, kind: SquadAsk['kind'], raisedBy?: SquadAskRecord['raisedBy']): void {
    for (const ask of this.deps.store.openAsksFor(jobId, kind)) {
      if (!raisedBy || ask.raisedBy === raisedBy) {
        this.deps.store.setAskState(ask.id, 'done', this.core.now())
      }
    }
  }

  /** A job the allowance holds raises its own spend ask, once (U18). */
  raiseSpendAsk(job: Job, reason: string): void {
    if (this.deps.store.hasAsk(job.id, 'spend', 'host')) return
    const runsOn = job.brand ?? this.allowance.brandForId(job.familiar)
    this.fileAsk(
      job.id,
      {
        kind: 'spend',
        why: `${reason}. "${job.title}" runs on ${runsOn ?? 'a brand'} that bills per use.`
      },
      'host'
    )
  }

  /**
   * A click on an ask (§6.2). `do` runs its action from the host: Send posts
   * the draft, Delete deletes, Allow once lets that one job spend past the
   * allowance (U18), and a stuck note is just read. `dismiss` drops it. A failed
   * action keeps the ask open with the error on it, and throws. `draft` is a
   * post's text as you edited it, sent in place of the job's.
   */
  async act(id: string, action: AskAction, draft?: string): Promise<SquadAskRecord> {
    const rec = this.deps.store.getAsk(id)
    if (!rec) throw new Error(`No squad ask "${id}".`)
    if (rec.state !== 'open') throw new Error(`That ask is already ${rec.state}.`)
    const close = (state: SquadAskState): SquadAskRecord => {
      const out = this.deps.store.setAskState(id, state, this.core.now()) ?? rec
      this.deps.onChange?.()
      return out
    }
    if (action === 'dismiss') return close('dismissed')
    try {
      const edited = draft?.trim()
      await this.run(
        rec.ask.kind === 'post' && edited ? { ...rec.ask, draft: edited } : rec.ask,
        rec.familiar
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.deps.store.setAskState(id, 'open', this.core.now(), message)
      this.deps.onChange?.()
      throw err
    }
    return close('done')
  }

  /**
   * Act on multiple asks sequentially (SH8), avoiding parallel `git push origin --delete`
   * lock races. Emits one `onChange()` at the end. Failed asks remain open with
   * their error message recorded, and later asks still execute.
   */
  async actMany(ids: readonly string[], action: AskAction): Promise<SquadAskBulkResult> {
    const succeeded: string[] = []
    const failed: { id: string; error: string }[] = []
    let changed = false
    for (const id of new Set(ids)) {
      const rec = this.deps.store.getAsk(id)
      if (!rec) {
        failed.push({ id, error: `No squad ask "${id}".` })
        continue
      }
      if (rec.state !== 'open') {
        failed.push({ id, error: `That ask is already ${rec.state}.` })
        continue
      }
      if (action === 'dismiss') {
        this.deps.store.setAskState(id, 'dismissed', this.core.now())
        succeeded.push(id)
        changed = true
        continue
      }
      try {
        await this.run(rec.ask, rec.familiar)
        this.deps.store.setAskState(id, 'done', this.core.now())
        succeeded.push(id)
        changed = true
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        this.deps.store.setAskState(id, 'open', this.core.now(), message)
        failed.push({ id, error: message })
        changed = true
      }
    }
    if (changed) this.deps.onChange?.()
    return { succeeded, failed }
  }

  private async run(ask: SquadAsk, familiar: FamiliarId | null): Promise<void> {
    const job = 'jobId' in ask ? this.deps.store.getJob(ask.jobId) : null
    if ('jobId' in ask && !job) throw new Error('The job that asked is gone.')
    switch (ask.kind) {
      case 'post': {
        const target = parsePostTarget(ask.target)
        if (target.kind === 'by-hand') {
          throw new Error(
            `Kleron can't send to "${target.text}". Copy the draft, send it yourself, then dismiss this.`
          )
        }
        if (!this.deps.act) throw new Error("Kleron can't send from here.")
        await this.deps.act.post(job!, target, ask.draft)
        return
      }
      case 'delete': {
        const target = parseDeleteTarget(ask.target)
        if ('error' in target) throw new Error(target.error)
        if (!this.deps.act) throw new Error("Kleron can't delete from here.")
        await this.deps.act.remove(job!, target)
        return
      }
      case 'spend':
        this.core.update(job!.id, { spendAllowed: true })
        void this.core.pump()
        return
      case 'stuck':
        return
      case 'handoff':
        // Your OK files it past the depth (R33).
        await this.file(
          job!,
          {
            title: ask.title,
            body: ask.body,
            ...(ask.workstream ? { workstream: ask.workstream } : {})
          },
          this.depthFrom(job!)
        )
        return
      case 'doc-edit':
        if (ask.target === 'playbook') {
          if (!this.deps.playbooks) throw new Error("Kleron's playbook editor isn't open.")
          if (!familiar) throw new Error("This playbook edit isn't attached to a Familiar.")
          await this.deps.playbooks.editPlaybook(familiar, {
            op: ask.op,
            ...(ask.section ? { section: ask.section } : {}),
            ...(ask.find !== undefined ? { find: ask.find } : {}),
            content: ask.content
          })
          return
        }
        if (!this.deps.aboutYou) throw new Error("Kleron's About you file isn't open.")
        await this.deps.aboutYou.applyEdit({
          op: ask.op,
          ...(ask.section ? { section: ask.section } : {}),
          ...(ask.find !== undefined ? { find: ask.find } : {}),
          content: ask.content
        })
        return
      case 'memory':
        // Retired by FP5; historical closed rows stay readable, open ones can only be dismissed.
        throw new Error(
          'Squad memory was retired in favor of you.md and Playbook edits. Dismiss this item.'
        )
      case 'route':
        // Answered with the Familiar you pick (SquadRouting.answer), not a bare click.
        throw new Error('Pick the Familiar that should take it.')
      default:
        throw new Error(`A ${ask.kind} ask isn't answered from here yet.`)
    }
  }

  // ── Hand-offs (R32–R34) ───────────────────────────────────────────────────

  /**
   * The job that filed `cardId`, as the receiving brief tells it (R34). Its
   * checkpoint is read now, so a pickup gets where it has got to since filing.
   */
  originOf(spaceId: string, cardId: string): JobOrigin | null {
    const h = this.deps.store.handoffForCard(spaceId, cardId)
    if (!h) return null
    const summary = this.deps.store.getJob(h.fromJobId)?.checkpoint?.summary ?? h.summary
    return {
      by: this.core.nameOf(h.familiar),
      from: h.from,
      depth: h.depth,
      ...(summary ? { summary } : {})
    }
  }

  /** How "Filed by Pip · from …" names a job: its card's workstream id, else its title. */
  private async fromLabel(job: Job): Promise<string> {
    const ref = job.cardId ? (await this.deps.card(job.spaceId, job.cardId))?.ref : undefined
    return ref ?? `"${job.title}"`
  }

  /**
   * File cross-domain work from `jobId` into Agent To Do (R32). Routing sends
   * it on like any card. A job that itself came from a hand-off can't hand off
   * again: the card waits in Needs you for your OK instead (R33).
   */
  async fileHandoff(jobId: string, input: HandoffInput): Promise<HandoffOutcome> {
    const job = this.core.jobOf(jobId)
    const title = input.title.trim()
    if (!title) throw new Error('A card needs a title.')
    const card: HandoffInput = {
      title,
      body: input.body.trim(),
      ...(input.labels?.length ? { labels: input.labels } : {})
    }
    const workstream =
      input.workstream?.trim() ||
      (job.cardId ? (await this.deps.card(job.spaceId, job.cardId))?.workstream : undefined)
    if (workstream) card.workstream = workstream

    const depth = this.depthFrom(job)
    if (depth > HANDOFF_MAX_DEPTH) {
      const ask: SquadAsk = {
        kind: 'handoff',
        jobId,
        title,
        body: card.body,
        ...(workstream ? { workstream } : {}),
        from: await this.fromLabel(job)
      }
      const existing = this.findOpenDuplicate(ask, job.spaceId)
      if (existing) return { asked: existing }
      const rec = this.open(ask, job, 'host')
      this.record(rec, job)
      return { asked: rec }
    }
    return this.file(job, card, depth)
  }

  /** The depth a card filed from `job` has: one past the hand-off its own card came from. */
  private depthFrom(job: Job): number {
    const origin = job.cardId ? this.deps.store.handoffForCard(job.spaceId, job.cardId) : null
    return (origin?.depth ?? 0) + 1
  }

  private async file(job: Job, input: HandoffInput, depth: number): Promise<HandoffOutcome> {
    if (!this.deps.fileCard) throw new Error("Kleron can't file cards from here.")
    // Where the job has got to, fresh: the receiving brief carries it (R34).
    const chat = job.chatId ? this.deps.readChat(job.chatId) : null
    const progress = chat ? jobProgress(job, chat, this.core.now()) : {}
    const current = Object.keys(progress).length ? (this.core.update(job.id, progress) ?? job) : job
    const card = await this.deps.fileCard(job.spaceId, input)
    const summary = current.checkpoint?.summary
    const filed: CardHandoff = {
      id: ulid(),
      spaceId: job.spaceId,
      cardId: card.id,
      familiar: job.familiar,
      fromJobId: job.id,
      ...(job.cardId ? { fromCardId: job.cardId } : {}),
      from: await this.fromLabel(job),
      ...(job.chatId ? { chatId: job.chatId } : {}),
      ...(summary ? { summary } : {}),
      depth,
      createdAt: this.core.now()
    }
    this.deps.store.insertHandoff(filed)
    this.deps.onChange?.()
    return { filed, card }
  }
}
