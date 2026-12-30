// Event-driven Mission orchestration service: SQLite persistence, boot recovery, child lifecycle
// callbacks (space status + stream events + Familiar jobs), and auto-resume guardrails.

import type Database from 'better-sqlite3'
import type { Job } from '../../shared/familiar/squad'
import {
  buildMissionWorktreeBranch,
  type AddMilestoneInput,
  type CreateMissionInput,
  type MilestoneStatus,
  type MissionAutoResumeEvent,
  type MissionChildEvent,
  type MissionMilestoneRecord,
  type MissionRecord,
  type MissionWithMilestones,
  type UpdateMilestoneInput,
  type UpdateMissionInput
} from '../../shared/missions'
import type { SettingsSchema } from '../../shared/settings/types'
import { dispatchOutcome, type SpaceStatusReport } from '../../shared/spaces'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '../../shared/streamEvents'
import { recordDiagnostic } from '../diagnostics/record'
import type { DispatchedChat } from '../kleron-tools/hub'
import { onSpaceStatusReports } from '../kleron-tools/spaces'
import { getChatDatabase } from './ChatDatabase'
import { SCRATCH_PROJECT_KEY } from './chatDbRouting'
import {
  addMilestone as dbAddMilestone,
  createMission as dbCreateMission,
  deleteMission as dbDeleteMission,
  getMilestone as dbGetMilestone,
  getMilestoneByChildChatId as dbGetMilestoneByChildChatId,
  getMission as dbGetMission,
  getMissionByConversation as dbGetMissionByConversation,
  getMissionWithMilestones as dbGetMissionWithMilestones,
  listMilestones as dbListMilestones,
  listMissions as dbListMissions,
  markUnfinishedMissionsInterrupted as dbMarkUnfinishedMissionsInterrupted,
  updateMilestone as dbUpdateMilestone,
  updateMission as dbUpdateMission
} from './MissionDatabase'
import { settingsService } from './SettingsService'
import { broadcast, onBroadcast } from './windowBroadcast'

const TERMINAL_MILESTONE_STATUSES: ReadonlySet<MilestoneStatus> = new Set([
  'done',
  'failed',
  'interrupted'
])

const BLOCKING_MILESTONE_STATUSES: ReadonlySet<MilestoneStatus> = new Set([
  'running',
  'needs-you',
  'failed'
])

const MAX_SUMMARY_CHARS = 500

export interface StartFamiliarJobInput {
  familiar: string
  spaceId: string
  message: string
  cardId?: string
}

export type MissionSettings = Pick<
  SettingsSchema,
  'missions.defaultAutoResume' | 'missions.maxAutoTurns'
>

export interface MissionServiceDeps {
  getDb: () => Database.Database
  getSetting: <K extends keyof MissionSettings>(key: K) => MissionSettings[K]
  broadcast: (channel: string, ...args: unknown[]) => void
  readChat?: (chatId: string) => DispatchedChat | null
  startFamiliarJob?: (input: StartFamiliarJobInput) => Promise<Job>
  now?: () => number
}

export interface RecordSpaceDispatchInput {
  missionId: string
  milestoneId?: string
  spaceId: string
  childChatId: string
  worktreePath?: string | null
  branchName?: string | null
  cardId?: string | null
  title?: string
}

export interface DispatchFamiliarMilestoneInput {
  missionId: string
  milestoneId?: string
  familiarId: string
  spaceId: string
  prompt: string
  title?: string
  cardId?: string
}

function trimSummary(text: string | undefined): string | undefined {
  const cleaned = text?.trim()
  if (!cleaned) return undefined
  return cleaned.length > MAX_SUMMARY_CHARS ? `${cleaned.slice(0, MAX_SUMMARY_CHARS)}…` : cleaned
}

function buildAutoResumePrompt(
  mission: MissionRecord,
  milestones: readonly MissionMilestoneRecord[],
  completed: MissionMilestoneRecord
): string {
  const lines = [
    `Mission "${mission.title}" update: milestone "${completed.title}" finished.`,
    ...(completed.summary ? [`Summary: ${completed.summary}`] : []),
    '',
    'Current milestones:',
    ...milestones.map((m) => {
      const target =
        m.targetKind === 'familiar'
          ? `familiar:${m.familiarId ?? '?'}`
          : `space:${m.spaceId ?? '?'}`
      return `- [${m.status}] ${m.title} (${target})`
    }),
    '',
    'Review the completed work and continue the Mission.'
  ]
  return lines.join('\n')
}

export class MissionService {
  private readonly deps: MissionServiceDeps
  private bootRecovered = false
  private installed = false
  private unsubscribers: Array<() => void> = []
  /** Tracks Familiar squad jobs dispatched for Mission milestones before/after `childChatId` exists. */
  private readonly familiarJobToMilestone = new Map<string, string>()

  constructor(deps?: Partial<MissionServiceDeps>) {
    this.deps = {
      getDb: deps?.getDb ?? (() => getChatDatabase(SCRATCH_PROJECT_KEY)),
      getSetting:
        deps?.getSetting ?? (<K extends keyof MissionSettings>(key: K) => settingsService.get(key)),
      broadcast: deps?.broadcast ?? broadcast,
      readChat: deps?.readChat,
      startFamiliarJob: deps?.startFamiliarJob,
      now: deps?.now
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  setChatReader(reader: ((chatId: string) => DispatchedChat | null) | undefined): void {
    this.deps.readChat = reader
  }

  setFamiliarJobStarter(
    starter: ((input: StartFamiliarJobInput) => Promise<Job>) | undefined
  ): void {
    this.deps.startFamiliarJob = starter
  }

  /**
   * Wire event-driven subscriptions (stream events + space status pushes) and run boot recovery
   * once. Safe to call repeatedly.
   */
  install(): void {
    if (this.installed) return
    this.installed = true
    this.recoverOnBoot()
    const offStream = onBroadcast((channel, args) => {
      if (channel !== 'parser:event') return
      const payload = args[0]
      if (Array.isArray(payload)) {
        this.handleStreamEvents(payload as StreamEvent[])
      } else if (payload && typeof payload === 'object') {
        this.handleStreamEvents([payload as StreamEvent])
      }
    })
    const offStatus = onSpaceStatusReports((reports) => {
      this.handleSpaceStatusReports(reports)
    })
    this.unsubscribers.push(offStream, offStatus)
  }

  dispose(): void {
    for (const off of this.unsubscribers) off()
    this.unsubscribers = []
    this.installed = false
  }

  /**
   * Guardrail 2 (App restart): mark any active mission or running/needs-you milestone from a prior
   * session as `interrupted`, pause `auto_resume` with `pauseReason: 'app-restart'`, and never
   * auto-resume on boot.
   */
  recoverOnBoot(force = false): string[] {
    if (this.bootRecovered && !force) return []
    this.bootRecovered = true

    const db = this.deps.getDb()
    const affectedIds = dbMarkUnfinishedMissionsInterrupted(db, this.now())
    if (affectedIds.length === 0) return []

    recordDiagnostic({
      level: 'info',
      tag: 'missions',
      msg: 'marked unfinished missions interrupted on boot',
      data: { missionIds: affectedIds, count: affectedIds.length }
    })

    for (const missionId of affectedIds) {
      const full = dbGetMissionWithMilestones(db, missionId)
      if (!full) continue
      for (const milestone of full.milestones) {
        if (milestone.status !== 'interrupted') continue
        const event: MissionChildEvent = {
          missionId: full.id,
          milestoneId: milestone.id,
          conversationId: full.conversationId,
          childChatId: milestone.childChatId ?? '',
          kind: 'interrupted',
          autoResumePaused: true,
          pauseReason: 'app-restart',
          shouldQueueNextTurn: false
        }
        this.deps.broadcast('mission:event', event)
      }
    }
    this.deps.broadcast('mission:changed')
    return affectedIds
  }

  listMissions(): MissionWithMilestones[] {
    const db = this.deps.getDb()
    return dbListMissions(db).map((m) => ({
      ...m,
      milestones: dbListMilestones(db, m.id)
    }))
  }

  getMission(id: string): MissionWithMilestones | null {
    return dbGetMissionWithMilestones(this.deps.getDb(), id)
  }

  getMissionByConversation(conversationId: string): MissionWithMilestones | null {
    const db = this.deps.getDb()
    const mission = dbGetMissionByConversation(db, conversationId)
    if (!mission) return null
    return {
      ...mission,
      milestones: dbListMilestones(db, mission.id)
    }
  }

  createMission(input: CreateMissionInput): MissionWithMilestones {
    const db = this.deps.getDb()
    const autoResume =
      input.autoResume !== undefined
        ? input.autoResume
        : (this.deps.getSetting('missions.defaultAutoResume') ?? true)
    const mission = dbCreateMission(db, { ...input, autoResume }, this.now())
    this.deps.broadcast('mission:changed')
    return { ...mission, milestones: [] }
  }

  updateMission(id: string, patch: UpdateMissionInput): MissionWithMilestones | null {
    const db = this.deps.getDb()
    const updated = dbUpdateMission(db, id, patch, this.now())
    if (!updated) return null
    this.deps.broadcast('mission:changed')
    return { ...updated, milestones: dbListMilestones(db, id) }
  }

  deleteMission(id: string): boolean {
    const deleted = dbDeleteMission(this.deps.getDb(), id)
    if (deleted) this.deps.broadcast('mission:changed')
    return deleted
  }

  addMilestone(input: AddMilestoneInput): MissionMilestoneRecord {
    const milestone = dbAddMilestone(this.deps.getDb(), input, this.now())
    this.deps.broadcast('mission:changed')
    return milestone
  }

  updateMilestone(id: string, patch: UpdateMilestoneInput): MissionMilestoneRecord | null {
    const updated = dbUpdateMilestone(this.deps.getDb(), id, patch, this.now())
    if (!updated) return null
    this.deps.broadcast('mission:changed')
    return updated
  }

  setAutoResume(missionId: string, autoResume: boolean): MissionWithMilestones | null {
    const db = this.deps.getDb()
    const existing = dbGetMission(db, missionId)
    if (!existing) return null
    const updated = dbUpdateMission(
      db,
      missionId,
      {
        autoResume,
        pauseReason: autoResume ? null : (existing.pauseReason ?? 'user')
      },
      this.now()
    )
    if (!updated) return null
    this.deps.broadcast('mission:changed')
    return { ...updated, milestones: dbListMilestones(db, missionId) }
  }

  resetAutoTurnCount(missionId: string): MissionWithMilestones | null {
    return this.updateMission(missionId, { autoTurnCount: 0 })
  }

  /**
   * Explicit human resume: resets the consecutive auto-turn counter, clears any pause reason,
   * re-enables `autoResume`, and transitions the mission back to `active`.
   */
  resumeMission(missionId: string): MissionWithMilestones | null {
    const db = this.deps.getDb()
    const existing = dbGetMission(db, missionId)
    if (!existing) return null
    const updated = dbUpdateMission(
      db,
      missionId,
      {
        status: 'active',
        autoResume: true,
        autoTurnCount: 0,
        pauseReason: null
      },
      this.now()
    )
    if (!updated) return null
    this.deps.broadcast('mission:changed')
    return { ...updated, milestones: dbListMilestones(db, missionId) }
  }

  /** Build the git branch `mission/<mission-slug>/<milestone-slug>` for a dispatch. */
  resolveWorktreeBranch(
    missionId: string,
    milestoneId?: string,
    fallbackMilestoneTitle?: string
  ): string {
    const db = this.deps.getDb()
    const mission = dbGetMission(db, missionId)
    const milestone = milestoneId ? dbGetMilestone(db, milestoneId) : null
    const missionSlug = mission?.title || missionId
    const milestoneSlug = milestone?.title || fallbackMilestoneTitle || milestoneId || 'milestone'
    return buildMissionWorktreeBranch(missionSlug, milestoneSlug)
  }

  /** Link a dispatched space child chat and its isolated worktree onto a Mission milestone. */
  recordSpaceDispatch(input: RecordSpaceDispatchInput): MissionMilestoneRecord | null {
    const db = this.deps.getDb()
    const mission = dbGetMission(db, input.missionId)
    if (!mission) return null
    const now = this.now()

    let milestone: MissionMilestoneRecord | null = null
    if (input.milestoneId) {
      const existing = dbGetMilestone(db, input.milestoneId)
      if (existing && existing.missionId === input.missionId) {
        milestone = dbUpdateMilestone(
          db,
          existing.id,
          {
            status: 'running',
            targetKind: 'space',
            spaceId: input.spaceId,
            childChatId: input.childChatId,
            worktreePath: input.worktreePath ?? existing.worktreePath,
            branchName: input.branchName ?? existing.branchName,
            ...(input.cardId !== undefined ? { cardId: input.cardId } : {}),
            error: null
          },
          now
        )
      }
    }

    if (!milestone) {
      milestone = dbAddMilestone(
        db,
        {
          ...(input.milestoneId ? { id: input.milestoneId } : {}),
          missionId: input.missionId,
          title: input.title?.trim() || 'Space milestone',
          status: 'running',
          targetKind: 'space',
          spaceId: input.spaceId,
          childChatId: input.childChatId,
          worktreePath: input.worktreePath ?? null,
          branchName: input.branchName ?? null,
          cardId: input.cardId ?? null
        },
        now
      )
    }

    if (mission.status === 'draft') {
      dbUpdateMission(db, mission.id, { status: 'active' }, now)
    }
    this.deps.broadcast('mission:changed')
    return milestone
  }

  /** Dispatch a Familiar-targeted milestone through the Squad host and link it to SQLite. */
  async dispatchFamiliarMilestone(
    input: DispatchFamiliarMilestoneInput
  ): Promise<{ job: Job; milestone: MissionMilestoneRecord }> {
    const db = this.deps.getDb()
    const mission = dbGetMission(db, input.missionId)
    if (!mission) throw new Error(`No Mission "${input.missionId}".`)
    if (!this.deps.startFamiliarJob) {
      throw new Error('The Familiar squad is off: turn on Familiar first.')
    }

    const job = await this.deps.startFamiliarJob({
      familiar: input.familiarId,
      spaceId: input.spaceId,
      message: input.prompt,
      ...(input.cardId ? { cardId: input.cardId } : {})
    })

    const now = this.now()
    const status: MilestoneStatus = job.state === 'running' ? 'running' : 'queued'
    let milestone: MissionMilestoneRecord | null = null
    if (input.milestoneId) {
      const existing = dbGetMilestone(db, input.milestoneId)
      if (existing && existing.missionId === input.missionId) {
        milestone = dbUpdateMilestone(
          db,
          existing.id,
          {
            status,
            targetKind: 'familiar',
            familiarId: input.familiarId,
            spaceId: input.spaceId,
            childChatId: job.chatId ?? existing.childChatId,
            worktreePath: job.worktree ?? existing.worktreePath,
            branchName: job.branch || existing.branchName,
            ...(input.cardId !== undefined ? { cardId: input.cardId } : {}),
            error: null
          },
          now
        )
      }
    }

    if (!milestone) {
      milestone = dbAddMilestone(
        db,
        {
          ...(input.milestoneId ? { id: input.milestoneId } : {}),
          missionId: input.missionId,
          title: input.title?.trim() || job.title || `Familiar ${input.familiarId}`,
          status,
          targetKind: 'familiar',
          familiarId: input.familiarId,
          spaceId: input.spaceId,
          childChatId: job.chatId ?? null,
          worktreePath: job.worktree ?? null,
          branchName: job.branch || null,
          cardId: input.cardId ?? null
        },
        now
      )
    }

    this.familiarJobToMilestone.set(job.id, milestone.id)
    if (mission.status === 'draft') {
      dbUpdateMission(db, mission.id, { status: 'active' }, now)
    }
    this.deps.broadcast('mission:changed')
    return { job, milestone }
  }

  /** React to Familiar job state transitions from `SquadHost.onJobState`. */
  handleFamiliarJobState(
    job: Pick<Job, 'id' | 'chatId' | 'worktree' | 'branch' | 'state' | 'waitReason' | 'parkedBy'>
  ): void {
    const db = this.deps.getDb()
    const mappedId = this.familiarJobToMilestone.get(job.id)
    const milestone =
      (mappedId ? dbGetMilestone(db, mappedId) : null) ??
      (job.chatId ? dbGetMilestoneByChildChatId(db, job.chatId) : null)
    if (!milestone) return

    if (job.state === 'running') {
      dbUpdateMilestone(
        db,
        milestone.id,
        {
          status: 'running',
          ...(job.chatId ? { childChatId: job.chatId } : {}),
          ...(job.worktree ? { worktreePath: job.worktree } : {}),
          ...(job.branch ? { branchName: job.branch } : {}),
          error: null
        },
        this.now()
      )
      this.deps.broadcast('mission:changed')
      return
    }

    if (job.state === 'done' || job.state === 'in-review') {
      this.familiarJobToMilestone.delete(job.id)
      this.completeMilestone(milestone, job.chatId ?? milestone.childChatId ?? '', undefined)
      return
    }

    if (job.state === 'stuck' || job.state === 'cancelled') {
      this.familiarJobToMilestone.delete(job.id)
      this.failMilestone(
        milestone,
        job.chatId ?? milestone.childChatId ?? '',
        job.waitReason || `Familiar job ${job.state}`
      )
      return
    }

    if (job.state === 'parked' && job.parkedBy === 'quit') {
      this.familiarJobToMilestone.delete(job.id)
      dbUpdateMilestone(db, milestone.id, { status: 'interrupted' }, this.now())
      dbUpdateMission(
        db,
        milestone.missionId,
        { status: 'interrupted', autoResume: false, pauseReason: 'app-restart' },
        this.now()
      )
      this.deps.broadcast('mission:changed')
    }
  }

  /** React to a Familiar job raising an ask (`SquadHost.onAsk`). */
  handleFamiliarAsk(job: Pick<Job, 'id' | 'chatId'>, summary?: string): void {
    const db = this.deps.getDb()
    const mappedId = this.familiarJobToMilestone.get(job.id)
    const milestone =
      (mappedId ? dbGetMilestone(db, mappedId) : null) ??
      (job.chatId ? dbGetMilestoneByChildChatId(db, job.chatId) : null)
    if (!milestone) return
    this.markMilestoneNeedsYou(milestone, job.chatId ?? milestone.childChatId ?? '', summary)
  }

  /** React to renderer `spaces:set-status` pushes for tracked Mission child chats. */
  handleSpaceStatusReports(reports: readonly SpaceStatusReport[]): void {
    const db = this.deps.getDb()
    const attentionByChat = new Map<string, string>()
    const runningChats = new Set<string>()
    const reportedSpaces = new Set<string>()

    for (const report of reports) {
      reportedSpaces.add(report.id)
      for (const item of report.attention) {
        if (!item.conversationId) continue
        const prev = attentionByChat.get(item.conversationId)
        attentionByChat.set(item.conversationId, prev ? `${prev}; ${item.label}` : item.label)
      }
      for (const agent of report.agents) {
        if (agent.conversationId) runningChats.add(agent.conversationId)
      }
    }

    for (const [chatId, detail] of attentionByChat) {
      this.handleChildNeedsYou(chatId, detail)
    }

    // Reconcile tracked active milestones in reported spaces:
    // - A `needs-you` child that resumed running returns to `running`.
    // - A `running`/`needs-you` child absent from both `agents` and `attention` whose persisted
    //   chat already settled settles its milestone via `dispatchOutcome`.
    const missions = dbListMissions(db)
    for (const mission of missions) {
      if (mission.status !== 'active' && mission.status !== 'paused') continue
      for (const milestone of dbListMilestones(db, mission.id)) {
        if (!milestone.childChatId) continue
        if (milestone.status !== 'running' && milestone.status !== 'needs-you') continue

        const chatId = milestone.childChatId
        if (attentionByChat.has(chatId)) continue
        if (runningChats.has(chatId)) {
          if (milestone.status === 'needs-you') {
            dbUpdateMilestone(db, milestone.id, { status: 'running' }, this.now())
            this.deps.broadcast('mission:changed')
          }
          continue
        }

        if (milestone.spaceId && reportedSpaces.has(milestone.spaceId) && this.deps.readChat) {
          const chat = this.deps.readChat(chatId)
          if (!chat) continue
          const outcome = dispatchOutcome(chat.messages)
          if (!outcome) continue
          if (outcome.status === 'failed') {
            this.handleChildFailed(chatId, outcome.error || 'Child agent turn failed')
          } else {
            this.handleChildCompleted(chatId, trimSummary(outcome.reply.content))
          }
        }
      }
    }
  }

  /** React to `parser:event` stream batches for tracked Mission child chats. */
  handleStreamEvents(events: readonly StreamEvent[]): void {
    const db = this.deps.getDb()
    for (const event of events) {
      if (!event.agentId?.startsWith(STREAM_TERMINAL_PREFIX)) continue
      const childChatId = event.agentId.slice(STREAM_TERMINAL_PREFIX.length)
      if (!childChatId) continue

      const milestone = dbGetMilestoneByChildChatId(db, childChatId)
      if (!milestone || TERMINAL_MILESTONE_STATUSES.has(milestone.status)) continue

      switch (event.type) {
        case 'turn:start':
          if (milestone.status === 'queued' || milestone.status === 'needs-you') {
            dbUpdateMilestone(db, milestone.id, { status: 'running' }, this.now())
            this.deps.broadcast('mission:changed')
          }
          break
        case 'agent:permission-request':
          this.markMilestoneNeedsYou(
            milestone,
            childChatId,
            event.permission?.description || event.message || 'Needs your input'
          )
          break
        case 'agent:error':
          this.failMilestone(milestone, childChatId, event.message || 'Child agent turn failed')
          break
        case 'agent:complete':
        case 'turn:end': {
          if (event.type === 'turn:end' && event.answeredNothing) break
          const chat = this.deps.readChat?.(childChatId) ?? null
          const outcome = chat ? dispatchOutcome(chat.messages) : null
          if (outcome?.status === 'failed') {
            this.failMilestone(milestone, childChatId, outcome.error || 'Child agent turn failed')
          } else {
            const summary = trimSummary(outcome?.reply.content || event.message)
            this.completeMilestone(milestone, childChatId, summary)
          }
          break
        }
      }
    }
  }

  handleChildNeedsYou(childChatId: string, summary?: string): MissionChildEvent | null {
    const milestone = dbGetMilestoneByChildChatId(this.deps.getDb(), childChatId)
    if (!milestone) return null
    return this.markMilestoneNeedsYou(milestone, childChatId, summary)
  }

  handleChildCompleted(childChatId: string, summary?: string): MissionChildEvent | null {
    const milestone = dbGetMilestoneByChildChatId(this.deps.getDb(), childChatId)
    if (!milestone) return null
    return this.completeMilestone(milestone, childChatId, summary)
  }

  handleChildFailed(childChatId: string, error: string): MissionChildEvent | null {
    const milestone = dbGetMilestoneByChildChatId(this.deps.getDb(), childChatId)
    if (!milestone) return null
    return this.failMilestone(milestone, childChatId, error)
  }

  private markMilestoneNeedsYou(
    milestone: MissionMilestoneRecord,
    childChatId: string,
    summary?: string
  ): MissionChildEvent | null {
    if (TERMINAL_MILESTONE_STATUSES.has(milestone.status)) return null
    const cleanSummary = trimSummary(summary)
    if (milestone.status === 'needs-you' && (cleanSummary ?? null) === milestone.summary) {
      return null
    }
    const db = this.deps.getDb()
    const mission = dbGetMission(db, milestone.missionId)
    if (!mission) return null

    dbUpdateMilestone(
      db,
      milestone.id,
      {
        status: 'needs-you',
        ...(cleanSummary !== undefined ? { summary: cleanSummary } : {})
      },
      this.now()
    )

    const event: MissionChildEvent = {
      missionId: mission.id,
      milestoneId: milestone.id,
      conversationId: mission.conversationId,
      childChatId,
      kind: 'needs-you',
      ...(cleanSummary ? { summary: cleanSummary } : {}),
      shouldQueueNextTurn: false
    }
    this.deps.broadcast('mission:changed')
    this.deps.broadcast('mission:event', event)
    return event
  }

  /**
   * Guardrail 1 (Child failure): mark the milestone `failed`, pause `auto_resume` with
   * `pauseReason: 'child-failed'`, and never queue an auto-resume turn.
   */
  private failMilestone(
    milestone: MissionMilestoneRecord,
    childChatId: string,
    error: string
  ): MissionChildEvent | null {
    if (TERMINAL_MILESTONE_STATUSES.has(milestone.status)) return null
    const db = this.deps.getDb()
    const mission = dbGetMission(db, milestone.missionId)
    if (!mission) return null

    const now = this.now()
    const reason = error.trim() || 'Child run failed'
    dbUpdateMilestone(
      db,
      milestone.id,
      {
        status: 'failed',
        error: reason
      },
      now
    )
    dbUpdateMission(
      db,
      mission.id,
      {
        autoResume: false,
        status: 'paused',
        pauseReason: 'child-failed'
      },
      now
    )

    recordDiagnostic({
      level: 'warn',
      tag: 'missions',
      msg: 'mission child failed; auto-resume paused',
      data: {
        missionId: mission.id,
        milestoneId: milestone.id,
        childChatId,
        pauseReason: 'child-failed'
      }
    })

    const event: MissionChildEvent = {
      missionId: mission.id,
      milestoneId: milestone.id,
      conversationId: mission.conversationId,
      childChatId,
      kind: 'failed',
      error: reason,
      autoResumePaused: true,
      pauseReason: 'child-failed',
      shouldQueueNextTurn: false
    }
    this.deps.broadcast('mission:changed')
    this.deps.broadcast('mission:event', event)
    return event
  }

  /**
   * Guardrail 3 (Max auto turns): when all active/blocking milestones for an active mission with
   * `auto_resume = true` have finished, pause `auto_resume` if `auto_turn_count >= maxAutoTurns`,
   * otherwise increment `auto_turn_count` and emit `mission:auto-resume` to queue the next turn.
   */
  private completeMilestone(
    milestone: MissionMilestoneRecord,
    childChatId: string,
    summary?: string
  ): MissionChildEvent | null {
    if (TERMINAL_MILESTONE_STATUSES.has(milestone.status)) return null
    const db = this.deps.getDb()
    const now = this.now()
    const cleanSummary = trimSummary(summary)

    const updatedMilestone = dbUpdateMilestone(
      db,
      milestone.id,
      {
        status: 'done',
        error: null,
        ...(cleanSummary !== undefined ? { summary: cleanSummary } : {})
      },
      now
    )
    if (!updatedMilestone) return null

    const mission = dbGetMission(db, milestone.missionId)
    if (!mission) return null

    const milestones = dbListMilestones(db, mission.id)
    const hasBlocking = milestones.some((m) => BLOCKING_MILESTONE_STATUSES.has(m.status))

    if (hasBlocking || mission.status !== 'active' || !mission.autoResume) {
      const event: MissionChildEvent = {
        missionId: mission.id,
        milestoneId: milestone.id,
        conversationId: mission.conversationId,
        childChatId,
        kind: 'completed',
        ...(cleanSummary ? { summary: cleanSummary } : {}),
        shouldQueueNextTurn: false
      }
      this.deps.broadcast('mission:changed')
      this.deps.broadcast('mission:event', event)
      return event
    }

    const configuredMax = this.deps.getSetting('missions.maxAutoTurns')
    const maxAutoTurns =
      typeof configuredMax === 'number' && configuredMax >= 1 ? configuredMax : 10

    if (mission.autoTurnCount >= maxAutoTurns) {
      dbUpdateMission(
        db,
        mission.id,
        {
          autoResume: false,
          status: 'paused',
          pauseReason: 'max-auto-turns'
        },
        now
      )

      recordDiagnostic({
        level: 'info',
        tag: 'missions',
        msg: 'mission reached max auto turns; auto-resume paused',
        data: {
          missionId: mission.id,
          autoTurnCount: mission.autoTurnCount,
          maxAutoTurns
        }
      })

      const event: MissionChildEvent = {
        missionId: mission.id,
        milestoneId: milestone.id,
        conversationId: mission.conversationId,
        childChatId,
        kind: 'completed',
        ...(cleanSummary ? { summary: cleanSummary } : {}),
        autoResumePaused: true,
        pauseReason: 'max-auto-turns',
        shouldQueueNextTurn: false
      }
      this.deps.broadcast('mission:changed')
      this.deps.broadcast('mission:event', event)
      return event
    }

    const nextAutoTurnCount = mission.autoTurnCount + 1
    const updatedMission =
      dbUpdateMission(db, mission.id, { autoTurnCount: nextAutoTurnCount }, now) ?? mission

    const event: MissionChildEvent = {
      missionId: mission.id,
      milestoneId: milestone.id,
      conversationId: mission.conversationId,
      childChatId,
      kind: 'completed',
      ...(cleanSummary ? { summary: cleanSummary } : {}),
      shouldQueueNextTurn: true
    }
    const autoResumeEvent: MissionAutoResumeEvent = {
      missionId: mission.id,
      milestoneId: milestone.id,
      conversationId: mission.conversationId,
      autoTurnCount: nextAutoTurnCount,
      maxAutoTurns,
      prompt: buildAutoResumePrompt(updatedMission, milestones, updatedMilestone)
    }

    this.deps.broadcast('mission:changed')
    this.deps.broadcast('mission:event', event)
    this.deps.broadcast('mission:auto-resume', autoResumeEvent)
    return event
  }
}

export const missionService = new MissionService()
