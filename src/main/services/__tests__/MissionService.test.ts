// @vitest-environment node
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { DatabaseSync } from 'node:sqlite'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getVersion: () => '0.0.0-test' },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: () => {}
}))

import { runMigrations } from '../migrations/MigrationRunner'
import {
  addMilestone,
  createMission,
  deleteMission,
  getMilestoneByChildChatId,
  getMission,
  getMissionByConversation,
  getMissionWithMilestones,
  listMilestones,
  listMissions,
  markUnfinishedMissionsInterrupted,
  updateMilestone,
  updateMission
} from '../MissionDatabase'
import { MissionService } from '../MissionService'
import type { MissionAutoResumeEvent, MissionChildEvent } from '../../../shared/missions'
import type { SpaceStatusReport } from '../../../shared/spaces'
import type { StreamEvent } from '../../../shared/streamEvents'
import type { Job } from '../../../shared/familiar/squad'

/**
 * Minimal better-sqlite3 shim over node:sqlite (better-sqlite3 is compiled for Electron's ABI).
 */
function openTestDb(filePath: string): Database.Database {
  const raw = new DatabaseSync(filePath)
  raw.exec('PRAGMA foreign_keys = ON')
  let depth = 0
  const shim = {
    pragma(sql: string) {
      raw.exec(`PRAGMA ${sql}`)
    },
    exec(sql: string) {
      raw.exec(sql)
    },
    prepare(sql: string) {
      return raw.prepare(sql)
    },
    transaction<T extends (...args: unknown[]) => unknown>(fn: T): T {
      return ((...args: unknown[]) => {
        const sp = `sp_${++depth}`
        raw.exec(depth === 1 ? 'BEGIN' : `SAVEPOINT ${sp}`)
        try {
          const out = fn(...args)
          raw.exec(depth === 1 ? 'COMMIT' : `RELEASE SAVEPOINT ${sp}`)
          return out
        } catch (err) {
          raw.exec(depth === 1 ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${sp}`)
          throw err
        } finally {
          depth--
        }
      }) as T
    },
    close() {
      raw.close()
    }
  } as unknown as Database.Database
  runMigrations(shim)
  return shim
}

describe('MissionDatabase & SQLite persistence (035_hub_missions)', () => {
  let dir: string
  let dbFile: string
  let db: Database.Database

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kleron-missions-db-'))
    dbFile = join(dir, 'chat.db')
    db = openTestDb(dbFile)
  })

  afterEach(() => {
    try {
      db.close()
    } catch {
      // already closed by test
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('persists missions and milestones across DB close and reopen', () => {
    const mission = createMission(
      db,
      {
        id: 'm-1',
        conversationId: 'hub-conv-1',
        title: 'Launch Missions',
        goal: 'Persist state and handle child callbacks',
        status: 'active',
        autoResume: true
      },
      1000
    )
    const ms = addMilestone(
      db,
      {
        id: 'ms-1',
        missionId: mission.id,
        title: 'SQLite schema',
        status: 'running',
        targetKind: 'space',
        spaceId: 'space-a',
        childChatId: 'child-1',
        worktreePath: '/repo/.claude/worktrees/mission-launch-missions-sqlite-schema',
        branchName: 'mission/launch-missions/sqlite-schema',
        cardId: 'WS73-5'
      },
      1010
    )
    expect(ms.ordinal).toBe(0)

    db.close()
    db = openTestDb(dbFile)

    const loaded = getMissionWithMilestones(db, 'm-1')
    expect(loaded).not.toBeNull()
    expect(loaded?.title).toBe('Launch Missions')
    expect(loaded?.goal).toBe('Persist state and handle child callbacks')
    expect(loaded?.autoResume).toBe(true)
    expect(loaded?.milestones).toHaveLength(1)
    expect(loaded?.milestones[0]).toMatchObject({
      id: 'ms-1',
      status: 'running',
      spaceId: 'space-a',
      childChatId: 'child-1',
      branchName: 'mission/launch-missions/sqlite-schema',
      cardId: 'WS73-5'
    })
    expect(getMissionByConversation(db, 'hub-conv-1')?.id).toBe('m-1')
    expect(getMilestoneByChildChatId(db, 'child-1')?.id).toBe('ms-1')
    expect(listMissions(db)).toHaveLength(1)
  })

  it('supports update, ordinal auto-increment, and cascading delete', () => {
    const m = createMission(db, { conversationId: 'conv-2', title: 'Alpha' }, 1000)
    const a = addMilestone(db, { missionId: m.id, title: 'Step 1' }, 1001)
    const b = addMilestone(db, { missionId: m.id, title: 'Step 2' }, 1002)
    expect(a.ordinal).toBe(0)
    expect(b.ordinal).toBe(1)

    const updatedMission = updateMission(
      db,
      m.id,
      { status: 'paused', autoResume: false, pauseReason: 'user' },
      1005
    )
    expect(updatedMission).toMatchObject({
      status: 'paused',
      autoResume: false,
      pauseReason: 'user'
    })

    const updatedMs = updateMilestone(
      db,
      a.id,
      { status: 'done', summary: 'All green', settlementStatus: 'merged' },
      1006
    )
    expect(updatedMs).toMatchObject({
      status: 'done',
      summary: 'All green',
      settlementStatus: 'merged'
    })

    expect(deleteMission(db, m.id)).toBe(true)
    expect(getMission(db, m.id)).toBeNull()
    expect(listMilestones(db, m.id)).toEqual([])
  })

  it('marks active missions and running/needs-you milestones interrupted on restart without touching finished ones', () => {
    const active = createMission(
      db,
      { id: 'm-active', conversationId: 'c-1', title: 'Active', status: 'active' },
      1000
    )
    addMilestone(db, { id: 'ms-run', missionId: active.id, title: 'Running', status: 'running' })
    addMilestone(db, {
      id: 'ms-wait',
      missionId: active.id,
      title: 'Waiting',
      status: 'needs-you'
    })
    addMilestone(db, { id: 'ms-done', missionId: active.id, title: 'Done', status: 'done' })
    addMilestone(db, { id: 'ms-queued', missionId: active.id, title: 'Queued', status: 'queued' })

    const completed = createMission(
      db,
      { id: 'm-done', conversationId: 'c-2', title: 'Done', status: 'completed' },
      1000
    )
    addMilestone(db, { id: 'ms-c-done', missionId: completed.id, title: 'Done', status: 'done' })

    const affected = markUnfinishedMissionsInterrupted(db, 2000)
    expect(affected).toEqual(['m-active'])

    const reloaded = getMissionWithMilestones(db, 'm-active')!
    expect(reloaded.status).toBe('interrupted')
    expect(reloaded.autoResume).toBe(false)
    expect(reloaded.pauseReason).toBe('app-restart')
    expect(reloaded.milestones.map((m) => [m.id, m.status])).toEqual([
      ['ms-run', 'interrupted'],
      ['ms-wait', 'interrupted'],
      ['ms-done', 'done'],
      ['ms-queued', 'queued']
    ])

    expect(getMission(db, 'm-done')?.status).toBe('completed')
  })
})

describe('MissionService lifecycle, callbacks, and auto-resume guardrails', () => {
  let dir: string
  let dbFile: string
  let db: Database.Database
  let settings: { 'missions.defaultAutoResume': boolean; 'missions.maxAutoTurns': number }
  let broadcasts: Array<{ channel: string; args: unknown[] }>
  let clock: number
  let service: MissionService

  const eventsOf = (channel: string): unknown[] =>
    broadcasts.filter((b) => b.channel === channel).map((b) => b.args[0])

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'kleron-missions-svc-'))
    dbFile = join(dir, 'chat.db')
    db = openTestDb(dbFile)
    settings = { 'missions.defaultAutoResume': true, 'missions.maxAutoTurns': 10 }
    broadcasts = []
    clock = 10_000
    service = new MissionService({
      getDb: () => db,
      getSetting: (key) => settings[key],
      broadcast: (channel, ...args) => broadcasts.push({ channel, args }),
      now: () => ++clock
    })
  })

  afterEach(() => {
    service.dispose()
    try {
      db.close()
    } catch {
      // already closed by test
    }
    rmSync(dir, { recursive: true, force: true })
  })

  it('uses missions.defaultAutoResume when creating a mission without an explicit flag', () => {
    settings['missions.defaultAutoResume'] = false
    const m = service.createMission({ conversationId: 'hub-1', title: 'Manual Mission' })
    expect(m.autoResume).toBe(false)
  })

  it('Guardrail 2 (App restart): marks unfinished runs interrupted on boot and never auto-resumes', () => {
    const m = service.createMission({
      id: 'm-boot',
      conversationId: 'hub-boot',
      title: 'Overnight work',
      status: 'active',
      autoResume: true
    })
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-boot',
      spaceId: 'space-a',
      childChatId: 'child-boot',
      worktreePath: '/repo/.claude/worktrees/mission-overnight-work-ms-boot',
      branchName: 'mission/overnight-work/ms-boot',
      title: 'Build feature'
    })

    // Simulate process restart: close DB, reopen, boot a fresh MissionService.
    db.close()
    db = openTestDb(dbFile)
    broadcasts = []
    const restarted = new MissionService({
      getDb: () => db,
      getSetting: (key) => settings[key],
      broadcast: (channel, ...args) => broadcasts.push({ channel, args }),
      now: () => ++clock
    })

    const affected = restarted.recoverOnBoot()
    expect(affected).toEqual(['m-boot'])

    const loaded = restarted.getMission('m-boot')!
    expect(loaded.status).toBe('interrupted')
    expect(loaded.autoResume).toBe(false)
    expect(loaded.pauseReason).toBe('app-restart')
    expect(loaded.milestones[0].status).toBe('interrupted')

    const childEvents = eventsOf('mission:event') as MissionChildEvent[]
    expect(childEvents).toHaveLength(1)
    expect(childEvents[0]).toMatchObject({
      missionId: 'm-boot',
      milestoneId: 'ms-boot',
      childChatId: 'child-boot',
      kind: 'interrupted',
      autoResumePaused: true,
      pauseReason: 'app-restart',
      shouldQueueNextTurn: false
    })
    expect(eventsOf('mission:auto-resume')).toHaveLength(0)
  })

  it('handles needs-you via space status reports and resumes back to running when cleared', () => {
    const m = service.createMission({
      conversationId: 'hub-1',
      title: 'Deploy API',
      status: 'active'
    })
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-1',
      spaceId: 'space-a',
      childChatId: 'chat-a',
      title: 'Run migrations'
    })
    broadcasts = []

    const needsYouReport: SpaceStatusReport = {
      id: 'space-a',
      status: 'needs-you',
      attention: [
        {
          kind: 'permission',
          label: 'Claude wants to run Bash',
          createdAt: clock,
          context: 'Run migrations',
          conversationId: 'chat-a'
        }
      ],
      agents: [{ name: 'Run migrations', step: 'Bash', conversationId: 'chat-a' }],
      devServers: []
    }
    service.handleSpaceStatusReports([needsYouReport])

    expect(service.getMission(m.id)?.milestones[0]).toMatchObject({
      status: 'needs-you',
      summary: 'Claude wants to run Bash'
    })
    expect(eventsOf('mission:event')).toEqual([
      expect.objectContaining({
        missionId: m.id,
        milestoneId: 'ms-1',
        childChatId: 'chat-a',
        kind: 'needs-you',
        summary: 'Claude wants to run Bash',
        shouldQueueNextTurn: false
      })
    ])

    // Duplicate status push with the same attention item should not spam events.
    broadcasts = []
    service.handleSpaceStatusReports([needsYouReport])
    expect(eventsOf('mission:event')).toHaveLength(0)

    // User approves permission; space reports child running again.
    service.handleSpaceStatusReports([
      {
        id: 'space-a',
        status: 'running',
        attention: [],
        agents: [{ name: 'Run migrations', step: 'Testing', conversationId: 'chat-a' }],
        devServers: []
      }
    ])
    expect(service.getMission(m.id)?.milestones[0].status).toBe('running')
  })

  it('waits until all running milestones complete before emitting auto-resume, and ignores duplicate terminal events', () => {
    const m = service.createMission({
      conversationId: 'hub-par',
      title: 'Parallel Ship',
      status: 'active',
      autoResume: true
    })
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-1',
      spaceId: 'space-a',
      childChatId: 'chat-1',
      title: 'Backend'
    })
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-2',
      spaceId: 'space-b',
      childChatId: 'chat-2',
      title: 'Frontend'
    })
    broadcasts = []

    // First child completes while second is still running -> NO auto-resume yet.
    const complete1: StreamEvent = {
      type: 'agent:complete',
      agentId: 'stream:chat-1',
      timestamp: clock,
      message: 'Backend ready'
    }
    service.handleStreamEvents([complete1])

    expect(service.getMission(m.id)?.autoTurnCount).toBe(0)
    expect(eventsOf('mission:auto-resume')).toHaveLength(0)
    expect(eventsOf('mission:event')).toEqual([
      expect.objectContaining({
        milestoneId: 'ms-1',
        kind: 'completed',
        shouldQueueNextTurn: false
      })
    ])

    // Second child completes (followed by a trailing turn:end) -> increments autoTurnCount ONCE
    // and emits mission:auto-resume ONCE.
    broadcasts = []
    service.handleStreamEvents([
      {
        type: 'agent:complete',
        agentId: 'stream:chat-2',
        timestamp: clock,
        message: 'Frontend ready'
      },
      {
        type: 'turn:end',
        agentId: 'stream:chat-2',
        timestamp: clock + 1,
        message: ''
      }
    ])

    expect(service.getMission(m.id)?.autoTurnCount).toBe(1)
    expect(eventsOf('mission:event')).toEqual([
      expect.objectContaining({
        missionId: m.id,
        milestoneId: 'ms-2',
        kind: 'completed',
        shouldQueueNextTurn: true
      })
    ])
    const autoResumes = eventsOf('mission:auto-resume') as MissionAutoResumeEvent[]
    expect(autoResumes).toHaveLength(1)
    expect(autoResumes[0]).toMatchObject({
      missionId: m.id,
      milestoneId: 'ms-2',
      conversationId: 'hub-par',
      autoTurnCount: 1,
      maxAutoTurns: 10
    })
  })

  it('Guardrail 1 (Child failure): pauses auto_resume on child failure and never queues next turn', () => {
    const m = service.createMission({
      conversationId: 'hub-fail',
      title: 'Fix CI',
      status: 'active',
      autoResume: true
    })
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-fail',
      spaceId: 'space-a',
      childChatId: 'chat-fail',
      title: 'Patch parser'
    })
    broadcasts = []

    service.handleStreamEvents([
      {
        type: 'agent:error',
        agentId: 'stream:chat-fail',
        timestamp: clock,
        message: 'Tests failed with exit code 1'
      },
      // Subsequent turn:end must not override failed status.
      {
        type: 'turn:end',
        agentId: 'stream:chat-fail',
        timestamp: clock + 1,
        message: ''
      }
    ])

    const loaded = service.getMission(m.id)!
    expect(loaded.status).toBe('paused')
    expect(loaded.autoResume).toBe(false)
    expect(loaded.pauseReason).toBe('child-failed')
    expect(loaded.autoTurnCount).toBe(0)
    expect(loaded.milestones[0]).toMatchObject({
      status: 'failed',
      error: 'Tests failed with exit code 1'
    })

    expect(eventsOf('mission:event')).toEqual([
      expect.objectContaining({
        missionId: m.id,
        milestoneId: 'ms-fail',
        kind: 'failed',
        error: 'Tests failed with exit code 1',
        autoResumePaused: true,
        pauseReason: 'child-failed',
        shouldQueueNextTurn: false
      })
    ])
    expect(eventsOf('mission:auto-resume')).toHaveLength(0)
  })

  it('Guardrail 3 (Max auto turns): pauses auto_resume at missions.maxAutoTurns and human resume resets counter', () => {
    settings['missions.maxAutoTurns'] = 2
    const m = service.createMission({
      conversationId: 'hub-cap',
      title: 'Iterate',
      status: 'active',
      autoResume: true
    })

    // Auto turn 1
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-1',
      spaceId: 'space-a',
      childChatId: 'chat-1',
      title: 'Pass 1'
    })
    service.handleChildCompleted('chat-1', 'Pass 1 done')
    expect(service.getMission(m.id)?.autoTurnCount).toBe(1)
    expect(eventsOf('mission:auto-resume')).toHaveLength(1)

    // Auto turn 2 (reaches cap = 2)
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-2',
      spaceId: 'space-a',
      childChatId: 'chat-2',
      title: 'Pass 2'
    })
    service.handleChildCompleted('chat-2', 'Pass 2 done')
    expect(service.getMission(m.id)?.autoTurnCount).toBe(2)
    expect(eventsOf('mission:auto-resume')).toHaveLength(2)

    // Pass 3 finishes when autoTurnCount (2) >= maxAutoTurns (2) -> pause!
    broadcasts = []
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-3',
      spaceId: 'space-a',
      childChatId: 'chat-3',
      title: 'Pass 3'
    })
    service.handleChildCompleted('chat-3', 'Pass 3 done')

    const paused = service.getMission(m.id)!
    expect(paused.status).toBe('paused')
    expect(paused.autoResume).toBe(false)
    expect(paused.pauseReason).toBe('max-auto-turns')
    expect(paused.autoTurnCount).toBe(2)
    expect(eventsOf('mission:auto-resume')).toHaveLength(0)
    expect(eventsOf('mission:event')).toEqual([
      expect.objectContaining({
        missionId: m.id,
        milestoneId: 'ms-3',
        kind: 'completed',
        autoResumePaused: true,
        pauseReason: 'max-auto-turns',
        shouldQueueNextTurn: false
      })
    ])

    // Explicit human resume resets counter to 0 and re-enables auto_resume.
    const resumed = service.resumeMission(m.id)!
    expect(resumed).toMatchObject({
      status: 'active',
      autoResume: true,
      autoTurnCount: 0,
      pauseReason: null
    })

    // Next completion can auto-resume again!
    broadcasts = []
    service.recordSpaceDispatch({
      missionId: m.id,
      milestoneId: 'ms-4',
      spaceId: 'space-a',
      childChatId: 'chat-4',
      title: 'Pass 4'
    })
    service.handleChildCompleted('chat-4', 'Pass 4 done')
    expect(service.getMission(m.id)?.autoTurnCount).toBe(1)
    expect(eventsOf('mission:auto-resume')).toHaveLength(1)
  })

  it('supports Familiar-targeted milestones and updates status on job ask, completion, and failure', async () => {
    const startedJob: Job = {
      id: 'job-1',
      familiar: 'pip',
      spaceId: 'space-a',
      trigger: 'message',
      title: 'Audit API docs',
      brief: 'Audit API docs',
      branch: 'pip/audit-api-docs',
      worktree: null,
      chatId: null,
      state: 'queued',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
      verifyTries: 0,
      createdAt: clock
    }
    service.setFamiliarJobStarter(async () => startedJob)

    const m = service.createMission({
      conversationId: 'hub-fam',
      title: 'Docs Refresh',
      status: 'draft',
      autoResume: true
    })

    const { milestone } = await service.dispatchFamiliarMilestone({
      missionId: m.id,
      familiarId: 'pip',
      spaceId: 'space-a',
      prompt: 'Audit API docs',
      title: 'Pip audit'
    })
    expect(milestone).toMatchObject({
      targetKind: 'familiar',
      familiarId: 'pip',
      spaceId: 'space-a',
      status: 'queued',
      branchName: 'pip/audit-api-docs'
    })
    expect(service.getMission(m.id)?.status).toBe('active')

    // Familiar job starts running and gets a chatId + worktree.
    service.handleFamiliarJobState({
      id: 'job-1',
      chatId: 'fam-chat-1',
      worktree: '/repo/.claude/worktrees/pip-audit-api-docs',
      branch: 'pip/audit-api-docs',
      state: 'running'
    })
    expect(service.getMission(m.id)?.milestones[0]).toMatchObject({
      status: 'running',
      childChatId: 'fam-chat-1',
      worktreePath: '/repo/.claude/worktrees/pip-audit-api-docs'
    })

    // Familiar asks a question -> needs-you.
    broadcasts = []
    service.handleFamiliarAsk({ id: 'job-1', chatId: 'fam-chat-1' }, 'Should we update v1 docs?')
    expect(service.getMission(m.id)?.milestones[0].status).toBe('needs-you')
    expect(eventsOf('mission:event')).toEqual([
      expect.objectContaining({ kind: 'needs-you', childChatId: 'fam-chat-1' })
    ])

    // Familiar completes -> milestone done + auto-resume fires.
    broadcasts = []
    service.handleFamiliarJobState({
      id: 'job-1',
      chatId: 'fam-chat-1',
      worktree: '/repo/.claude/worktrees/pip-audit-api-docs',
      branch: 'pip/audit-api-docs',
      state: 'done'
    })
    expect(service.getMission(m.id)?.milestones[0].status).toBe('done')
    expect(eventsOf('mission:auto-resume')).toHaveLength(1)
  })
})
