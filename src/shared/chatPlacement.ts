// Where a chat's agent runs, and why. Written each time a session starts, so a
// restart carries on in the same place and a move can be shown.

import { pathBasename, sameLocalPath } from './platform'

export type ChatPlacementReason =
  /** The user turned FAFO on: their own checkout. */
  | 'fafo'
  | 'worktree-bound'
  /** The chat's kept worktree, found again after a restart. */
  | 'worktree-restored'
  | 'worktree-created'
  /** The folder isn't a git repository, so there is nothing to isolate. */
  | 'no-git'
  /** No project is open, or the chat belongs to the Hub. */
  | 'no-project'
  /** The caller prepared the folder (a bug diagnosis). */
  | 'prepared'

export interface ChatPlacement {
  cwd: string
  reason: ChatPlacementReason
  worktreeId?: string
  /** For display only: a branch can be renamed, so it never finds a worktree. */
  branch?: string
  at: number
}

/** A worktree could not be made for a chat that must not run in the user's checkout. */
export class IsolationFailedError extends Error {
  constructor(reason: string) {
    super(
      `${reason}. This chat runs in its own worktree, so it wasn't sent. ` +
        'Fix the repository (it needs git), then retry.'
    )
    this.name = 'IsolationFailedError'
  }
}

export function inWorktree(placement: ChatPlacement): boolean {
  return placement.reason.startsWith('worktree')
}

export function samePlace(a: ChatPlacement, b: ChatPlacement): boolean {
  return sameLocalPath(a.cwd, b.cwd)
}

/** "your checkout", or the worktree's folder name. */
export function placementLabel(placement: ChatPlacement): string {
  if (inWorktree(placement)) return `worktree ${pathBasename(placement.cwd)}`
  return placement.reason === 'fafo' ? 'your checkout' : pathBasename(placement.cwd)
}

/** The line a chat shows when its next session starts in another folder. */
export function placementChangeText(before: ChatPlacement, now: ChatPlacement): string {
  const branch = now.branch ? `, on ${now.branch}` : ''
  return `Now working in ${placementLabel(now)}${branch}. Before: ${placementLabel(before)}.`
}

/** What the agent is told once when its folder changed under an existing thread. */
export function placementChangeNote(before: ChatPlacement, now: ChatPlacement): string {
  return (
    `[Kleron] This chat's working folder changed from ${before.cwd} to ${now.cwd}. ` +
    'Paths and file contents from earlier in this thread may belong to the old folder: ' +
    'check them in the new one before you use them.'
  )
}

const REASONS: Record<ChatPlacementReason, true> = {
  fafo: true,
  'worktree-bound': true,
  'worktree-restored': true,
  'worktree-created': true,
  'no-git': true,
  'no-project': true,
  prepared: true
}

/** The stored record, or null when there is none or it can't be read. */
export function parsePlacement(raw: string | null | undefined): ChatPlacement | null {
  if (!raw) return null
  try {
    const p = JSON.parse(raw) as Partial<ChatPlacement> | null
    if (typeof p?.cwd !== 'string' || !p.reason || !(p.reason in REASONS)) return null
    return {
      cwd: p.cwd,
      reason: p.reason,
      ...(typeof p.worktreeId === 'string' && { worktreeId: p.worktreeId }),
      ...(typeof p.branch === 'string' && { branch: p.branch }),
      at: typeof p.at === 'number' ? p.at : 0
    }
  } catch {
    // unparseable stored JSON: treat as no record (per-row, so not logged)
    return null
  }
}
