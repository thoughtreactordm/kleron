// Pure SQLite operations for Hub Missions and Milestones. Accepts a `Database.Database`
// (from `ChatDatabase.ts` or an isolated test DB) so this module stays electron-free.

import crypto from 'crypto'
import type Database from 'better-sqlite3'
import { cachedStatement } from '../util/sqlStatements'
import type {
  AddMilestoneInput,
  CreateMissionInput,
  MilestoneStatus,
  MilestoneTargetKind,
  MissionMilestoneRecord,
  MissionRecord,
  MissionSettlementStatus,
  MissionStatus,
  MissionWithMilestones,
  UpdateMilestoneInput,
  UpdateMissionInput
} from '../../shared/missions'

interface MissionRow {
  id: string
  conversation_id: string
  title: string
  goal: string
  status: string
  auto_resume: number
  auto_turn_count: number
  pause_reason: string | null
  created_at: number
  updated_at: number
}

interface MilestoneRow {
  id: string
  mission_id: string
  ordinal: number
  title: string
  status: string
  target_kind: string
  space_id: string | null
  familiar_id: string | null
  child_chat_id: string | null
  worktree_path: string | null
  branch_name: string | null
  card_id: string | null
  settlement_status: string | null
  summary: string | null
  error: string | null
  created_at: number
  updated_at: number
}

const stmt = (db: Database.Database, sql: string): Database.Statement =>
  cachedStatement<Database.Statement>(db, sql)

function rowToMission(row: MissionRow): MissionRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    title: row.title,
    goal: row.goal,
    status: row.status as MissionStatus,
    autoResume: row.auto_resume === 1,
    autoTurnCount: row.auto_turn_count,
    pauseReason: row.pause_reason ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

function rowToMilestone(row: MilestoneRow): MissionMilestoneRecord {
  return {
    id: row.id,
    missionId: row.mission_id,
    ordinal: row.ordinal,
    title: row.title,
    status: row.status as MilestoneStatus,
    targetKind: row.target_kind as MilestoneTargetKind,
    spaceId: row.space_id ?? null,
    familiarId: row.familiar_id ?? null,
    childChatId: row.child_chat_id ?? null,
    worktreePath: row.worktree_path ?? null,
    branchName: row.branch_name ?? null,
    cardId: row.card_id ?? null,
    settlementStatus: (row.settlement_status as MissionSettlementStatus | null) ?? null,
    summary: row.summary ?? null,
    error: row.error ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function createMission(
  db: Database.Database,
  input: CreateMissionInput,
  now = Date.now()
): MissionRecord {
  const id = input.id ?? crypto.randomUUID()
  const status: MissionStatus = input.status ?? 'draft'
  const autoResume = input.autoResume ?? true
  const goal = input.goal ?? ''

  stmt(
    db,
    `INSERT INTO hub_missions (
       id, conversation_id, title, goal, status, auto_resume, auto_turn_count, pause_reason,
       created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
  ).run(id, input.conversationId, input.title, goal, status, autoResume ? 1 : 0, now, now)

  return {
    id,
    conversationId: input.conversationId,
    title: input.title,
    goal,
    status,
    autoResume,
    autoTurnCount: 0,
    pauseReason: null,
    createdAt: now,
    updatedAt: now
  }
}

export function getMission(db: Database.Database, id: string): MissionRecord | null {
  const row = stmt(db, 'SELECT * FROM hub_missions WHERE id = ?').get(id) as MissionRow | undefined
  return row ? rowToMission(row) : null
}

export function getMissionByConversation(
  db: Database.Database,
  conversationId: string
): MissionRecord | null {
  const row = stmt(
    db,
    'SELECT * FROM hub_missions WHERE conversation_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT 1'
  ).get(conversationId) as MissionRow | undefined
  return row ? rowToMission(row) : null
}

export function listMissions(db: Database.Database): MissionRecord[] {
  const rows = stmt(
    db,
    'SELECT * FROM hub_missions ORDER BY updated_at DESC, created_at DESC'
  ).all() as MissionRow[]
  return rows.map(rowToMission)
}

export function updateMission(
  db: Database.Database,
  id: string,
  patch: UpdateMissionInput,
  now = Date.now()
): MissionRecord | null {
  const existing = getMission(db, id)
  if (!existing) return null

  const sets: string[] = []
  const params: unknown[] = []

  if (patch.title !== undefined) {
    sets.push('title = ?')
    params.push(patch.title)
  }
  if (patch.goal !== undefined) {
    sets.push('goal = ?')
    params.push(patch.goal)
  }
  if (patch.status !== undefined) {
    sets.push('status = ?')
    params.push(patch.status)
  }
  if (patch.autoResume !== undefined) {
    sets.push('auto_resume = ?')
    params.push(patch.autoResume ? 1 : 0)
  }
  if (patch.autoTurnCount !== undefined) {
    sets.push('auto_turn_count = ?')
    params.push(patch.autoTurnCount)
  }
  if (patch.pauseReason !== undefined) {
    sets.push('pause_reason = ?')
    params.push(patch.pauseReason)
  }

  if (sets.length === 0) return existing

  sets.push('updated_at = ?')
  params.push(now, id)

  db.prepare(`UPDATE hub_missions SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  return getMission(db, id)
}

export function deleteMission(db: Database.Database, id: string): boolean {
  const result = stmt(db, 'DELETE FROM hub_missions WHERE id = ?').run(id)
  return Number(result.changes) > 0
}

export function addMilestone(
  db: Database.Database,
  input: AddMilestoneInput,
  now = Date.now()
): MissionMilestoneRecord {
  const id = input.id ?? crypto.randomUUID()
  let ordinal = input.ordinal
  if (ordinal === undefined) {
    const row = stmt(
      db,
      'SELECT COALESCE(MAX(ordinal), -1) AS maxOrdinal FROM hub_mission_milestones WHERE mission_id = ?'
    ).get(input.missionId) as { maxOrdinal: number }
    ordinal = row.maxOrdinal + 1
  }
  const status: MilestoneStatus = input.status ?? 'queued'
  const targetKind: MilestoneTargetKind = input.targetKind ?? 'space'

  stmt(
    db,
    `INSERT INTO hub_mission_milestones (
       id, mission_id, ordinal, title, status, target_kind, space_id, familiar_id, child_chat_id,
       worktree_path, branch_name, card_id, settlement_status, summary, error, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.missionId,
    ordinal,
    input.title,
    status,
    targetKind,
    input.spaceId ?? null,
    input.familiarId ?? null,
    input.childChatId ?? null,
    input.worktreePath ?? null,
    input.branchName ?? null,
    input.cardId ?? null,
    input.settlementStatus ?? null,
    input.summary ?? null,
    input.error ?? null,
    now,
    now
  )

  stmt(db, 'UPDATE hub_missions SET updated_at = ? WHERE id = ?').run(now, input.missionId)

  return {
    id,
    missionId: input.missionId,
    ordinal,
    title: input.title,
    status,
    targetKind,
    spaceId: input.spaceId ?? null,
    familiarId: input.familiarId ?? null,
    childChatId: input.childChatId ?? null,
    worktreePath: input.worktreePath ?? null,
    branchName: input.branchName ?? null,
    cardId: input.cardId ?? null,
    settlementStatus: input.settlementStatus ?? null,
    summary: input.summary ?? null,
    error: input.error ?? null,
    createdAt: now,
    updatedAt: now
  }
}

export function getMilestone(db: Database.Database, id: string): MissionMilestoneRecord | null {
  const row = stmt(db, 'SELECT * FROM hub_mission_milestones WHERE id = ?').get(id) as
    MilestoneRow | undefined
  return row ? rowToMilestone(row) : null
}

export function updateMilestone(
  db: Database.Database,
  id: string,
  patch: UpdateMilestoneInput,
  now = Date.now()
): MissionMilestoneRecord | null {
  const existing = getMilestone(db, id)
  if (!existing) return null

  const sets: string[] = []
  const params: unknown[] = []

  if (patch.ordinal !== undefined) {
    sets.push('ordinal = ?')
    params.push(patch.ordinal)
  }
  if (patch.title !== undefined) {
    sets.push('title = ?')
    params.push(patch.title)
  }
  if (patch.status !== undefined) {
    sets.push('status = ?')
    params.push(patch.status)
  }
  if (patch.targetKind !== undefined) {
    sets.push('target_kind = ?')
    params.push(patch.targetKind)
  }
  if (patch.spaceId !== undefined) {
    sets.push('space_id = ?')
    params.push(patch.spaceId)
  }
  if (patch.familiarId !== undefined) {
    sets.push('familiar_id = ?')
    params.push(patch.familiarId)
  }
  if (patch.childChatId !== undefined) {
    sets.push('child_chat_id = ?')
    params.push(patch.childChatId)
  }
  if (patch.worktreePath !== undefined) {
    sets.push('worktree_path = ?')
    params.push(patch.worktreePath)
  }
  if (patch.branchName !== undefined) {
    sets.push('branch_name = ?')
    params.push(patch.branchName)
  }
  if (patch.cardId !== undefined) {
    sets.push('card_id = ?')
    params.push(patch.cardId)
  }
  if (patch.settlementStatus !== undefined) {
    sets.push('settlement_status = ?')
    params.push(patch.settlementStatus)
  }
  if (patch.summary !== undefined) {
    sets.push('summary = ?')
    params.push(patch.summary)
  }
  if (patch.error !== undefined) {
    sets.push('error = ?')
    params.push(patch.error)
  }

  if (sets.length === 0) return existing

  sets.push('updated_at = ?')
  params.push(now, id)

  db.prepare(`UPDATE hub_mission_milestones SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  stmt(db, 'UPDATE hub_missions SET updated_at = ? WHERE id = ?').run(now, existing.missionId)
  return getMilestone(db, id)
}

export function getMilestoneByChildChatId(
  db: Database.Database,
  childChatId: string
): MissionMilestoneRecord | null {
  const row = stmt(
    db,
    'SELECT * FROM hub_mission_milestones WHERE child_chat_id = ? ORDER BY updated_at DESC LIMIT 1'
  ).get(childChatId) as MilestoneRow | undefined
  return row ? rowToMilestone(row) : null
}

export function listMilestones(db: Database.Database, missionId: string): MissionMilestoneRecord[] {
  const rows = stmt(
    db,
    'SELECT * FROM hub_mission_milestones WHERE mission_id = ? ORDER BY ordinal ASC, created_at ASC'
  ).all(missionId) as MilestoneRow[]
  return rows.map(rowToMilestone)
}

export function getMissionWithMilestones(
  db: Database.Database,
  id: string
): MissionWithMilestones | null {
  const mission = getMission(db, id)
  if (!mission) return null
  return {
    ...mission,
    milestones: listMilestones(db, id)
  }
}

/**
 * Boot recovery: mark any `active` missions or `running`/`needs-you` milestones left over from a
 * prior app session as `interrupted`, disable `auto_resume`, and record `pause_reason = 'app-restart'`
 * so unfinished edits are never silently re-run on startup. Returns the affected mission IDs.
 */
export function markUnfinishedMissionsInterrupted(
  db: Database.Database,
  now = Date.now()
): string[] {
  const affectedIds = new Set<string>()

  const run = db.transaction(() => {
    const activeMissions = stmt(
      db,
      "SELECT id FROM hub_missions WHERE status = 'active'"
    ).all() as Array<{ id: string }>
    for (const row of activeMissions) affectedIds.add(row.id)

    const unfinishedMilestones = stmt(
      db,
      "SELECT DISTINCT mission_id FROM hub_mission_milestones WHERE status IN ('running', 'needs-you')"
    ).all() as Array<{ mission_id: string }>
    for (const row of unfinishedMilestones) affectedIds.add(row.mission_id)

    if (affectedIds.size === 0) return

    stmt(
      db,
      "UPDATE hub_mission_milestones SET status = 'interrupted', updated_at = ? WHERE status IN ('running', 'needs-you')"
    ).run(now)

    const updateMissionStmt = stmt(
      db,
      "UPDATE hub_missions SET status = 'interrupted', auto_resume = 0, pause_reason = 'app-restart', updated_at = ? WHERE id = ?"
    )
    for (const missionId of affectedIds) {
      updateMissionStmt.run(now, missionId)
    }
  })

  run()
  return [...affectedIds]
}
