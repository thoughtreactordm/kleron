/**
 * Shared Hub Mission types and branch-naming helpers, used by main, preload and renderer.
 */

export type MissionStatus = 'draft' | 'active' | 'paused' | 'completed' | 'failed' | 'interrupted'

export type MilestoneStatus = 'queued' | 'running' | 'needs-you' | 'done' | 'failed' | 'interrupted'

export type MilestoneTargetKind = 'space' | 'familiar'

export type MissionSettlementStatus =
  | 'unsettled'
  | 'proposed'
  | 'merging'
  | 'merged'
  | 'pr-opened'
  | 'conflict'
  | 'discarded'
  | 'cleaned'

export type MissionSettlementMode = 'inspect' | 'merge' | 'pr' | 'cleanup'

export interface MissionSettlementSummary {
  milestoneId: string
  missionId: string
  spaceId: string | null
  branchName: string
  worktreePath: string | null
  targetBranch: string
  commitCount: number
  filesChanged: number
  insertions: number
  deletions: number
  dirtyActiveCheckout: boolean
  canFastForward: boolean
  conflictFiles?: string[]
  prUrl?: string
  status: MissionSettlementStatus
  message?: string
}

export interface MissionSettlementConflict {
  files: string[]
  reason: string
  activeCheckoutUntouched: true
}

export interface MissionSettlementResult {
  ok: boolean
  mode: MissionSettlementMode
  status: MissionSettlementStatus
  summary?: MissionSettlementSummary
  prUrl?: string
  conflict?: MissionSettlementConflict
  cleanedUp?: boolean
  error?: string
}

export interface MissionSettlementRequest {
  missionId: string
  milestoneId: string
  mode: MissionSettlementMode
  targetBranch?: string
  prTitle?: string
  prBody?: string
}

export type MissionPauseReason =
  'child-failed' | 'app-restart' | 'max-auto-turns' | 'user' | (string & {})

export interface MissionRecord {
  id: string
  conversationId: string
  title: string
  goal: string
  status: MissionStatus
  autoResume: boolean
  autoTurnCount: number
  pauseReason: string | null
  createdAt: number
  updatedAt: number
}

export interface MissionMilestoneRecord {
  id: string
  missionId: string
  ordinal: number
  title: string
  status: MilestoneStatus
  targetKind: MilestoneTargetKind
  spaceId: string | null
  familiarId: string | null
  childChatId: string | null
  worktreePath: string | null
  branchName: string | null
  cardId: string | null
  settlementStatus: MissionSettlementStatus | null
  summary: string | null
  error: string | null
  createdAt: number
  updatedAt: number
}

export type MissionWithMilestones = MissionRecord & {
  milestones: MissionMilestoneRecord[]
}

export type MissionChildEventKind = 'needs-you' | 'completed' | 'failed' | 'interrupted'

export interface MissionChildEvent {
  missionId: string
  milestoneId: string
  conversationId: string
  childChatId: string
  kind: MissionChildEventKind
  summary?: string
  error?: string
  autoResumePaused?: boolean
  pauseReason?: string
  shouldQueueNextTurn?: boolean
}

export interface MissionAutoResumeEvent {
  missionId: string
  milestoneId: string
  conversationId: string
  autoTurnCount: number
  maxAutoTurns: number
  prompt: string
}

export interface CreateMissionInput {
  id?: string
  conversationId: string
  title: string
  goal?: string
  status?: MissionStatus
  autoResume?: boolean
}

export interface UpdateMissionInput {
  title?: string
  goal?: string
  status?: MissionStatus
  autoResume?: boolean
  autoTurnCount?: number
  pauseReason?: string | null
}

export interface AddMilestoneInput {
  id?: string
  missionId: string
  ordinal?: number
  title: string
  status?: MilestoneStatus
  targetKind?: MilestoneTargetKind
  spaceId?: string | null
  familiarId?: string | null
  childChatId?: string | null
  worktreePath?: string | null
  branchName?: string | null
  cardId?: string | null
  settlementStatus?: MissionSettlementStatus | null
  summary?: string | null
  error?: string | null
}

export interface UpdateMilestoneInput {
  ordinal?: number
  title?: string
  status?: MilestoneStatus
  targetKind?: MilestoneTargetKind
  spaceId?: string | null
  familiarId?: string | null
  childChatId?: string | null
  worktreePath?: string | null
  branchName?: string | null
  cardId?: string | null
  settlementStatus?: MissionSettlementStatus | null
  summary?: string | null
  error?: string | null
}

const MAX_SLUG_SEGMENT_LEN = 48

function sanitizeBranchSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\.lock$/i, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_SEGMENT_LEN)
    .replace(/-+$/g, '')
  return cleaned || fallback
}

/**
 * Build a git-safe isolated worktree branch name for a Mission milestone:
 * `mission/<mission-slug>/<milestone-slug>`.
 */
export function buildMissionWorktreeBranch(missionSlug: string, milestoneSlug: string): string {
  const mission = sanitizeBranchSegment(missionSlug, 'mission')
  const milestone = sanitizeBranchSegment(milestoneSlug, 'milestone')
  return `mission/${mission}/${milestone}`
}
