// Mission worktree settlement service: non-mutating inspection, safe merge into target branch,
// GitHub PR creation, conflict escalation to Needs-You, and automatic worktree/branch cleanup.
// Injectable git/gh runners keep this module electron-free for real-git unit tests.

import fs from 'fs'
import { rm } from 'fs/promises'
import path from 'path'
import type Database from 'better-sqlite3'
import { errorMessage } from '../../shared/errorStrategy'
import type {
  MissionChildEvent,
  MissionMilestoneRecord,
  MissionRecord,
  MissionSettlementConflict,
  MissionSettlementRequest,
  MissionSettlementResult,
  MissionSettlementStatus,
  MissionSettlementSummary
} from '../../shared/missions'
import { foldPathCase } from '../../shared/platform'
import { recordDiagnostic } from '../diagnostics/record'
import { nestedWorktreesReason } from '../git/WorktreeService'
import { execFile } from '../platform/process'
import { runGh, type RunGhFn } from '../util/ghCli'
import { getChatDatabase } from './ChatDatabase'
import { SCRATCH_PROJECT_KEY } from './chatDbRouting'
import { getMilestone, getMission, updateMilestone, updateMission } from './MissionDatabase'
import { broadcast } from './windowBroadcast'

export interface GitCommandResult {
  code: number
  stdout: string
  stderr: string
}

export type GitRunner = (
  cwd: string,
  args: string[],
  env?: Record<string, string>
) => Promise<GitCommandResult>

export type GhRunner = RunGhFn

export interface MissionSettlementDeps {
  getDb: () => Database.Database
  resolveSpaceRepoPath: (spaceId: string) => string | null
  broadcast: (channel: string, ...args: unknown[]) => void
  runGit?: GitRunner
  runGh?: GhRunner
  now?: () => number
}

export function defaultGitRunner(
  cwd: string,
  args: string[],
  env?: Record<string, string>
): Promise<GitCommandResult> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', ...args],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: env ? { ...process.env, ...env } : undefined
      },
      (err, stdout, stderr) => {
        if (err && typeof err.code !== 'number') return reject(err)
        resolve({ code: err ? (err.code as number) : 0, stdout, stderr })
      }
    )
  })
}

function assertSafeRef(name: string): string {
  if (/^-/.test(name)) throw new Error(`Unsafe git ref "${name}": starts with dash`)
  if (/[\p{Cc}\s]/u.test(name)) {
    throw new Error(`Unsafe git ref "${name}": contains whitespace or control characters`)
  }
  return name
}

function splitZ(out: string): string[] {
  return out.split('\0').filter(Boolean)
}

function sameResolvedPath(a: string, b: string): boolean {
  const norm = (p: string): string => {
    try {
      return foldPathCase(fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p))
    } catch {
      // path disappeared or unreadable: fall back to lexical resolve
      return foldPathCase(path.resolve(p))
    }
  }
  return norm(a) === norm(b)
}

function extractPrUrl(text: string | null | undefined): string | undefined {
  if (!text) return undefined
  const prefixed = text.match(/PR:\s*(https?:\/\/\S+)/i)
  if (prefixed?.[1]) return prefixed[1]
  const ghPr = text.match(/https?:\/\/\S+\/pull\/\d+/i)
  return ghPr?.[0]
}

function appendPrUrlToSummary(existing: string | null, prUrl: string): string {
  const trimmed = existing?.trim()
  if (!trimmed) return `PR: ${prUrl}`
  if (trimmed.includes(prUrl)) return trimmed
  return `${trimmed}\nPR: ${prUrl}`
}

function extractUrlFromStdout(stdout: string): string | undefined {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = lines[i].match(/https?:\/\/\S+/)
    if (match?.[0]) return match[0]
  }
  return undefined
}

function buildDefaultPrBody(
  mission: MissionRecord,
  milestone: MissionMilestoneRecord,
  summary: MissionSettlementSummary
): string {
  const lines = [
    `## Mission: ${mission.title}`,
    '',
    `Milestone: **${milestone.title}**`,
    ...(milestone.summary ? ['', milestone.summary] : []),
    '',
    `Commits: ${summary.commitCount} | Files changed: ${summary.filesChanged} (+${summary.insertions} / -${summary.deletions})`
  ]
  return lines.join('\n')
}

interface ResolvedTarget {
  mission: MissionRecord
  milestone: MissionMilestoneRecord
  repoPath: string
  branchName: string
  targetBranch: string
  worktreePath: string | null
}

interface MergeDryRun {
  canFastForward: boolean
  alreadyMerged: boolean
  conflictFiles: string[]
  treeId?: string
}

export class MissionSettlementService {
  private readonly deps: Required<
    Pick<MissionSettlementDeps, 'getDb' | 'resolveSpaceRepoPath' | 'broadcast'>
  > & {
    runGit: GitRunner
    runGh: GhRunner
    now?: () => number
  }

  constructor(deps?: Partial<MissionSettlementDeps>) {
    this.deps = {
      getDb: deps?.getDb ?? (() => getChatDatabase(SCRATCH_PROJECT_KEY)),
      resolveSpaceRepoPath: deps?.resolveSpaceRepoPath ?? (() => null),
      broadcast: deps?.broadcast ?? broadcast,
      runGit: deps?.runGit ?? defaultGitRunner,
      runGh: deps?.runGh ?? runGh,
      now: deps?.now
    }
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  setSpaceRepoResolver(resolver: (spaceId: string) => string | null): void {
    this.deps.resolveSpaceRepoPath = resolver
  }

  /** Unified entry point for IPC (`mission:settle`) and `kleron_mission_settle`. */
  async settle(request: MissionSettlementRequest): Promise<MissionSettlementResult> {
    switch (request.mode) {
      case 'inspect':
        return this.inspectMilestoneWorktree(request)
      case 'merge':
        return this.mergeMilestoneWorktree(request)
      case 'pr':
        return this.openMilestonePr(request)
      case 'cleanup':
        return this.cleanupMilestoneWorktree(request)
    }
  }

  /**
   * Read-only inspection of a milestone's worktree/branch against `targetBranch`.
   * Never mutates the active checkout, index, or milestone worktree.
   */
  async inspectMilestoneWorktree(
    request: Omit<MissionSettlementRequest, 'mode'>
  ): Promise<MissionSettlementResult> {
    const resolved = await this.resolveTarget(
      request.missionId,
      request.milestoneId,
      request.targetBranch
    )
    if ('error' in resolved) {
      return {
        ok: false,
        mode: 'inspect',
        status: resolved.status,
        error: resolved.error
      }
    }

    try {
      const summary = await this.buildSummary(resolved)
      return {
        ok: true,
        mode: 'inspect',
        status: summary.status,
        summary,
        ...(summary.prUrl ? { prUrl: summary.prUrl } : {})
      }
    } catch (err) {
      return {
        ok: false,
        mode: 'inspect',
        status: resolved.milestone.settlementStatus ?? 'unsettled',
        error: errorMessage(err)
      }
    }
  }

  /**
   * Safely merge a milestone's worktree branch into `targetBranch`, then clean up the settled
   * worktree and temporary local branch. Never touches or corrupts the user's active checkout.
   */
  async mergeMilestoneWorktree(
    request: Omit<MissionSettlementRequest, 'mode'>
  ): Promise<MissionSettlementResult> {
    const resolved = await this.resolveTarget(
      request.missionId,
      request.milestoneId,
      request.targetBranch
    )
    if ('error' in resolved) {
      return {
        ok: false,
        mode: 'merge',
        status: resolved.status,
        error: resolved.error
      }
    }

    const { mission, milestone, repoPath, branchName, targetBranch, worktreePath } = resolved

    // 1. Protect the user's active checkout before doing anything.
    const dirtyFiles = await this.dirtyPaths(repoPath)
    const activeOp = await this.operationInProgress(repoPath)
    if (dirtyFiles.length > 0 || activeOp) {
      const baseSummary = await this.buildSummary(resolved).catch(() =>
        this.fallbackSummary(resolved, 'conflict', true)
      )
      const detail = activeOp
        ? `Active checkout has a git ${activeOp} in progress; merge aborted without touching your working tree.`
        : `Active checkout has uncommitted changes (${dirtyFiles.slice(0, 5).join(', ')}${dirtyFiles.length > 5 ? ', …' : ''}); merge aborted without touching your working tree.`
      return this.escalateNeedsYou(mission, milestone, {
        files: dirtyFiles,
        reason: 'dirty-active-checkout',
        message: detail,
        summary: { ...baseSummary, dirtyActiveCheckout: true, status: 'conflict', message: detail }
      })
    }

    // 2. Ensure the isolated milestone worktree has no unfinished rebase/merge, and commit any
    //    clean uncommitted edits inside the milestone worktree (never touching `repoPath`).
    if (worktreePath && fs.existsSync(worktreePath)) {
      const unfinished = await this.unfinishedWorktreeOperation(worktreePath)
      if (unfinished) {
        const baseSummary = await this.buildSummary(resolved).catch(() =>
          this.fallbackSummary(resolved, 'conflict', false)
        )
        return this.escalateNeedsYou(mission, milestone, {
          files: unfinished.files,
          reason: 'unfinished-worktree-operation',
          message: unfinished.error,
          summary: {
            ...baseSummary,
            conflictFiles:
              unfinished.files.length > 0 ? unfinished.files : baseSummary.conflictFiles,
            status: 'conflict',
            message: unfinished.error
          }
        })
      }
      try {
        await this.commitWorktreeLeftovers(
          worktreePath,
          `chore(mission): snapshot changes for ${milestone.title}`
        )
      } catch (err) {
        return {
          ok: false,
          mode: 'merge',
          status: milestone.settlementStatus ?? 'unsettled',
          cleanedUp: false,
          error: `Couldn't commit uncommitted changes in the milestone worktree: ${errorMessage(err)}`
        }
      }
    }

    // 3. Inspect and run a non-mutating dry-run merge BEFORE touching targetBranch.
    const summary = await this.buildSummary(resolved)
    const targetRef = `refs/heads/${targetBranch}`
    const sourceTip = await this.resolveSourceTip(repoPath, branchName, worktreePath)
    const targetTip = (await this.gitOk(repoPath, ['rev-parse', targetRef])).trim()
    const dryRun = await this.checkMergeDryRun(repoPath, targetTip, sourceTip)

    if (dryRun.conflictFiles.length > 0) {
      const detail = `Merge conflict merging "${branchName}" into "${targetBranch}" in ${dryRun.conflictFiles.join(', ')}. Active checkout was left untouched.`
      return this.escalateNeedsYou(mission, milestone, {
        files: dryRun.conflictFiles,
        reason: 'merge-conflict',
        message: detail,
        summary: {
          ...summary,
          conflictFiles: dryRun.conflictFiles,
          status: 'conflict',
          message: detail
        }
      })
    }

    // 4. Mark merging and execute the merge safely.
    const db = this.deps.getDb()
    updateMilestone(db, milestone.id, { settlementStatus: 'merging', error: null }, this.now())
    this.deps.broadcast('mission:changed')

    const activeBranch = await this.currentBranch(repoPath)

    if (!dryRun.alreadyMerged) {
      if (activeBranch === targetBranch) {
        const mergeIdentity = await this.gitIdentityArgs(repoPath)
        const mergeRun = await this.deps.runGit(repoPath, [
          ...mergeIdentity,
          'merge',
          '--no-edit',
          sourceTip
        ])
        const landed = await this.isAncestor(repoPath, sourceTip, 'HEAD')
        if (!landed) {
          const startedMerge = await this.refExists(repoPath, 'MERGE_HEAD')
          const unmerged = startedMerge ? await this.unmergedPaths(repoPath) : []
          if (startedMerge) {
            await this.deps.runGit(repoPath, ['merge', '--abort'])
          }
          const detail =
            unmerged.length > 0
              ? `Merge conflict merging "${branchName}" into "${targetBranch}" in ${unmerged.join(', ')}. Merge was aborted and active checkout left untouched.`
              : `Git did not finish merging "${branchName}" into "${targetBranch}": ${mergeRun.stderr.trim() || mergeRun.stdout.trim() || `exit ${mergeRun.code}`}`
          return this.escalateNeedsYou(mission, milestone, {
            files: unmerged,
            reason: 'merge-conflict',
            message: detail,
            summary: {
              ...summary,
              conflictFiles: unmerged.length > 0 ? unmerged : undefined,
              status: 'conflict',
              message: detail
            }
          })
        }
      } else {
        // Active checkout is on a different branch: update `targetBranch` via plumbing without
        // switching or touching the user's active checkout.
        const targetWorktree = await this.worktreeHoldingBranch(repoPath, targetBranch)
        if (targetWorktree) {
          const detail = `Target branch "${targetBranch}" is currently checked out at ${targetWorktree}; merge aborted without modifying either checkout.`
          return this.escalateNeedsYou(mission, milestone, {
            files: [],
            reason: 'target-branch-checked-out',
            message: detail,
            summary: { ...summary, status: 'conflict', message: detail }
          })
        }

        if (dryRun.canFastForward) {
          await this.gitOk(repoPath, ['update-ref', targetRef, sourceTip, targetTip])
        } else if (dryRun.treeId) {
          const commitEnv = await this.gitCommitIdentityEnv(repoPath)
          const mergeCommit = (
            await this.gitOk(
              repoPath,
              [
                'commit-tree',
                dryRun.treeId,
                '-p',
                targetTip,
                '-p',
                sourceTip,
                '-m',
                `Merge branch '${branchName}' into ${targetBranch}`
              ],
              commitEnv
            )
          ).trim()
          await this.gitOk(repoPath, ['update-ref', targetRef, mergeCommit, targetTip])
        } else {
          const detail = `Cannot merge "${branchName}" into "${targetBranch}" while active checkout is on "${activeBranch || 'detached HEAD'}".`
          return this.escalateNeedsYou(mission, milestone, {
            files: [],
            reason: 'merge-conflict',
            message: detail,
            summary: { ...summary, status: 'conflict', message: detail }
          })
        }
      }
    }

    // 5. Clean up the settled worktree directory and temporary local branch ref.
    const cleanedUp = await this.cleanupWorktreeAndBranch(repoPath, {
      worktreePath,
      branchName,
      targetBranch,
      activeBranch,
      deleteBranch: true,
      branchMerged: true
    })

    const settledMessage = dryRun.alreadyMerged
      ? `Branch "${branchName}" was already contained in "${targetBranch}"; worktree cleaned up.`
      : `Merged "${branchName}" into "${targetBranch}" and cleaned up the milestone worktree.`

    updateMilestone(
      db,
      milestone.id,
      {
        settlementStatus: 'merged',
        worktreePath: cleanedUp ? null : worktreePath,
        error: null
      },
      this.now()
    )
    this.deps.broadcast('mission:changed')

    return {
      ok: true,
      mode: 'merge',
      status: 'merged',
      summary: {
        ...summary,
        worktreePath: cleanedUp ? null : worktreePath,
        status: 'merged',
        message: settledMessage
      },
      cleanedUp
    }
  }

  /**
   * Push the milestone branch to `origin`, open a GitHub PR via `gh pr create`, record the PR URL,
   * and remove the local worktree directory while leaving the pushed remote branch intact.
   */
  async openMilestonePr(
    request: Omit<MissionSettlementRequest, 'mode'>
  ): Promise<MissionSettlementResult> {
    const resolved = await this.resolveTarget(
      request.missionId,
      request.milestoneId,
      request.targetBranch
    )
    if ('error' in resolved) {
      return {
        ok: false,
        mode: 'pr',
        status: resolved.status,
        error: resolved.error
      }
    }

    const { mission, milestone, repoPath, branchName, targetBranch, worktreePath } = resolved
    const currentStatus = milestone.settlementStatus ?? 'unsettled'

    if (worktreePath && fs.existsSync(worktreePath)) {
      const unfinished = await this.unfinishedWorktreeOperation(worktreePath)
      if (unfinished) {
        return {
          ok: false,
          mode: 'pr',
          status: currentStatus,
          cleanedUp: false,
          error: unfinished.error
        }
      }
      try {
        await this.commitWorktreeLeftovers(
          worktreePath,
          `chore(mission): snapshot changes for ${milestone.title}`
        )
      } catch (err) {
        return {
          ok: false,
          mode: 'pr',
          status: currentStatus,
          cleanedUp: false,
          error: `Couldn't commit uncommitted changes in the milestone worktree: ${errorMessage(err)}`
        }
      }
    }

    const summary = await this.buildSummary(resolved)
    if (summary.commitCount === 0) {
      return {
        ok: false,
        mode: 'pr',
        status: currentStatus,
        summary,
        cleanedUp: false,
        error: `Branch "${branchName}" has no commits ahead of "${targetBranch}" to open a pull request.`
      }
    }

    const pushCwd = worktreePath && fs.existsSync(worktreePath) ? worktreePath : repoPath
    const pushRun = await this.deps.runGit(pushCwd, ['push', '-u', 'origin', branchName])
    if (pushRun.code !== 0) {
      const detail = pushRun.stderr.trim() || pushRun.stdout.trim() || `exit ${pushRun.code}`
      recordDiagnostic({
        level: 'warn',
        tag: 'missions',
        msg: 'mission milestone git push failed during PR settlement',
        data: { missionId: mission.id, milestoneId: milestone.id, branchName }
      })
      return {
        ok: false,
        mode: 'pr',
        status: currentStatus,
        summary,
        cleanedUp: false,
        error: `Failed to push "${branchName}" to origin: ${detail}`
      }
    }

    const prTitle = request.prTitle?.trim() || `${mission.title}: ${milestone.title}`
    const prBody = request.prBody?.trim() || buildDefaultPrBody(mission, milestone, summary)

    let prStdout: string
    try {
      prStdout = await this.deps.runGh(
        [
          'pr',
          'create',
          '--base',
          targetBranch,
          '--head',
          branchName,
          '--title',
          prTitle,
          '--body',
          prBody
        ],
        repoPath
      )
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'missions',
        msg: 'mission milestone gh pr create failed',
        data: { missionId: mission.id, milestoneId: milestone.id, branchName }
      })
      return {
        ok: false,
        mode: 'pr',
        status: currentStatus,
        summary,
        cleanedUp: false,
        error: `Failed to create pull request for "${branchName}": ${errorMessage(err)}`
      }
    }

    const prUrl = extractUrlFromStdout(prStdout)
    if (!prUrl) {
      return {
        ok: false,
        mode: 'pr',
        status: currentStatus,
        summary,
        cleanedUp: false,
        error: 'gh pr create succeeded but did not return a pull request URL.'
      }
    }

    // Remove only the local worktree directory; keep the pushed remote branch intact for the PR.
    const activeBranch = await this.currentBranch(repoPath)
    const cleanedUp = await this.cleanupWorktreeAndBranch(repoPath, {
      worktreePath,
      branchName,
      targetBranch,
      activeBranch,
      deleteBranch: false,
      branchMerged: false
    })

    const db = this.deps.getDb()
    updateMilestone(
      db,
      milestone.id,
      {
        settlementStatus: 'pr-opened',
        worktreePath: cleanedUp ? null : worktreePath,
        summary: appendPrUrlToSummary(milestone.summary, prUrl),
        error: null
      },
      this.now()
    )
    this.deps.broadcast('mission:changed')

    return {
      ok: true,
      mode: 'pr',
      status: 'pr-opened',
      summary: {
        ...summary,
        worktreePath: cleanedUp ? null : worktreePath,
        prUrl,
        status: 'pr-opened',
        message: `Opened PR ${prUrl} and cleaned up the local worktree.`
      },
      prUrl,
      cleanedUp
    }
  }

  /**
   * Explicitly remove a milestone's worktree directory and temporary local branch ref.
   * Safe and idempotent when the worktree or branch was already removed.
   */
  async cleanupMilestoneWorktree(
    request: Omit<MissionSettlementRequest, 'mode'>
  ): Promise<MissionSettlementResult> {
    const db = this.deps.getDb()
    const mission = getMission(db, request.missionId)
    if (!mission) {
      return {
        ok: false,
        mode: 'cleanup',
        status: 'unsettled',
        error: `No Mission "${request.missionId}".`
      }
    }
    const milestone = getMilestone(db, request.milestoneId)
    if (!milestone || milestone.missionId !== mission.id) {
      return {
        ok: false,
        mode: 'cleanup',
        status: 'unsettled',
        error: `No milestone "${request.milestoneId}" in Mission "${mission.id}".`
      }
    }

    const repoPath = await this.resolveRepoPath(milestone)
    const activeBranch = repoPath ? await this.currentBranch(repoPath) : null
    const targetBranch = request.targetBranch?.trim() || activeBranch || ''

    if (repoPath) {
      await this.cleanupWorktreeAndBranch(repoPath, {
        worktreePath: milestone.worktreePath,
        branchName: milestone.branchName ?? '',
        targetBranch,
        activeBranch,
        deleteBranch: !!milestone.branchName,
        branchMerged: false
      })
    } else if (milestone.worktreePath && fs.existsSync(milestone.worktreePath)) {
      await rm(milestone.worktreePath, { recursive: true, force: true })
    }

    updateMilestone(
      db,
      milestone.id,
      {
        worktreePath: null,
        settlementStatus: 'cleaned'
      },
      this.now()
    )
    this.deps.broadcast('mission:changed')

    return {
      ok: true,
      mode: 'cleanup',
      status: 'cleaned',
      cleanedUp: true
    }
  }

  private escalateNeedsYou(
    mission: MissionRecord,
    milestone: MissionMilestoneRecord,
    input: {
      files: string[]
      reason: string
      message: string
      summary: MissionSettlementSummary
    }
  ): MissionSettlementResult {
    const db = this.deps.getDb()
    const now = this.now()

    updateMilestone(
      db,
      milestone.id,
      {
        status: 'needs-you',
        settlementStatus: 'conflict',
        error: input.message
      },
      now
    )
    updateMission(
      db,
      mission.id,
      {
        autoResume: false,
        ...(mission.status === 'active' ? { status: 'paused' } : {}),
        pauseReason: input.reason
      },
      now
    )

    recordDiagnostic({
      level: 'warn',
      tag: 'missions',
      msg: 'mission worktree settlement escalated to needs-you',
      data: {
        missionId: mission.id,
        milestoneId: milestone.id,
        reason: input.reason,
        conflictCount: input.files.length
      }
    })

    const event: MissionChildEvent = {
      missionId: mission.id,
      milestoneId: milestone.id,
      conversationId: mission.conversationId,
      childChatId: milestone.childChatId ?? '',
      kind: 'needs-you',
      summary: input.message,
      error: input.message,
      autoResumePaused: true,
      pauseReason: input.reason,
      shouldQueueNextTurn: false
    }
    this.deps.broadcast('mission:changed')
    this.deps.broadcast('mission:event', event)

    const conflict: MissionSettlementConflict = {
      files: input.files,
      reason: input.reason,
      activeCheckoutUntouched: true
    }

    return {
      ok: false,
      mode: 'merge',
      status: 'conflict',
      summary: input.summary,
      conflict,
      cleanedUp: false,
      error: input.message
    }
  }

  private async resolveTarget(
    missionId: string,
    milestoneId: string,
    requestedTargetBranch?: string
  ): Promise<ResolvedTarget | { error: string; status: MissionSettlementStatus }> {
    const db = this.deps.getDb()
    const mission = getMission(db, missionId)
    if (!mission) {
      return { error: `No Mission "${missionId}".`, status: 'unsettled' }
    }
    const milestone = getMilestone(db, milestoneId)
    if (!milestone || milestone.missionId !== mission.id) {
      return {
        error: `No milestone "${milestoneId}" in Mission "${mission.id}".`,
        status: 'unsettled'
      }
    }
    const status = milestone.settlementStatus ?? 'unsettled'

    const repoPath = await this.resolveRepoPath(milestone)
    if (!repoPath || !fs.existsSync(repoPath)) {
      return {
        error: `Could not locate the git repository for milestone "${milestone.title}".`,
        status
      }
    }

    let branchName = milestone.branchName?.trim() || ''
    if (!branchName && milestone.worktreePath && fs.existsSync(milestone.worktreePath)) {
      branchName = (await this.currentBranch(milestone.worktreePath)) ?? ''
    }
    if (!branchName) {
      return {
        error: `Milestone "${milestone.title}" has no worktree branch to settle.`,
        status
      }
    }
    assertSafeRef(branchName)

    const hasBranch = await this.refExists(repoPath, `refs/heads/${branchName}`)
    const hasWorktree = !!(milestone.worktreePath && fs.existsSync(milestone.worktreePath))
    if (!hasBranch && !hasWorktree) {
      return {
        error: `Branch "${branchName}" and its worktree no longer exist.`,
        status
      }
    }

    const targetBranch = await this.resolveTargetBranch(repoPath, requestedTargetBranch)
    if (!targetBranch) {
      return {
        error: requestedTargetBranch
          ? `Target branch "${requestedTargetBranch}" does not exist in ${repoPath}.`
          : `Could not determine a target branch in ${repoPath}.`,
        status
      }
    }
    assertSafeRef(targetBranch)

    return {
      mission,
      milestone,
      repoPath,
      branchName,
      targetBranch,
      worktreePath: milestone.worktreePath
    }
  }

  private async resolveRepoPath(milestone: MissionMilestoneRecord): Promise<string | null> {
    if (milestone.worktreePath && fs.existsSync(milestone.worktreePath)) {
      const list = await this.deps.runGit(milestone.worktreePath, [
        'worktree',
        'list',
        '--porcelain'
      ])
      if (list.code === 0) {
        const mainCheckout = /^worktree (.+)$/m.exec(list.stdout)?.[1]?.trim()
        if (mainCheckout && fs.existsSync(mainCheckout)) return mainCheckout
      }
    }
    if (milestone.spaceId) {
      const fromSpace = this.deps.resolveSpaceRepoPath(milestone.spaceId)
      if (fromSpace && fs.existsSync(fromSpace)) return fromSpace
    }
    return null
  }

  private async resolveTargetBranch(repoPath: string, requested?: string): Promise<string | null> {
    const trimmed = requested?.trim()
    if (trimmed) {
      assertSafeRef(trimmed)
      return (await this.refExists(repoPath, `refs/heads/${trimmed}`)) ? trimmed : null
    }
    const active = await this.currentBranch(repoPath)
    if (active) return active

    const originHead = await this.deps.runGit(repoPath, [
      'symbolic-ref',
      '--short',
      'refs/remotes/origin/HEAD'
    ])
    if (originHead.code === 0) {
      const stripped = originHead.stdout.trim().replace(/^origin\//, '')
      if (stripped && (await this.refExists(repoPath, `refs/heads/${stripped}`))) {
        return stripped
      }
    }
    for (const candidate of ['main', 'master']) {
      if (await this.refExists(repoPath, `refs/heads/${candidate}`)) return candidate
    }
    return null
  }

  private async buildSummary(resolved: ResolvedTarget): Promise<MissionSettlementSummary> {
    const { milestone, repoPath, branchName, targetBranch, worktreePath } = resolved
    const targetRef = `refs/heads/${targetBranch}`
    const sourceTip = await this.resolveSourceTip(repoPath, branchName, worktreePath)
    const targetTip = (await this.gitOk(repoPath, ['rev-parse', targetRef])).trim()

    const countOut = await this.gitOk(repoPath, [
      'rev-list',
      '--count',
      `${targetTip}..${sourceTip}`
    ])
    const commitCount = Number.parseInt(countOut.trim(), 10) || 0

    const numstatOut = await this.gitOk(repoPath, [
      'diff',
      '--numstat',
      '-z',
      '--no-renames',
      `${targetTip}...${sourceTip}`
    ])
    let filesChanged = 0
    let insertions = 0
    let deletions = 0
    for (const entry of splitZ(numstatOut)) {
      const [add, del] = entry.split('\t')
      filesChanged += 1
      insertions += Number(add) || 0
      deletions += Number(del) || 0
    }

    const dirtyActiveCheckout =
      (await this.dirtyPaths(repoPath)).length > 0 || !!(await this.operationInProgress(repoPath))
    const dryRun = await this.checkMergeDryRun(repoPath, targetTip, sourceTip)
    const prUrl = extractPrUrl(milestone.summary)

    return {
      milestoneId: milestone.id,
      missionId: milestone.missionId,
      spaceId: milestone.spaceId,
      branchName,
      worktreePath,
      targetBranch,
      commitCount,
      filesChanged,
      insertions,
      deletions,
      dirtyActiveCheckout,
      canFastForward: dryRun.canFastForward,
      ...(dryRun.conflictFiles.length > 0 ? { conflictFiles: dryRun.conflictFiles } : {}),
      ...(prUrl ? { prUrl } : {}),
      status: milestone.settlementStatus ?? 'unsettled'
    }
  }

  private fallbackSummary(
    resolved: ResolvedTarget,
    status: MissionSettlementStatus,
    dirtyActiveCheckout: boolean
  ): MissionSettlementSummary {
    return {
      milestoneId: resolved.milestone.id,
      missionId: resolved.milestone.missionId,
      spaceId: resolved.milestone.spaceId,
      branchName: resolved.branchName,
      worktreePath: resolved.worktreePath,
      targetBranch: resolved.targetBranch,
      commitCount: 0,
      filesChanged: 0,
      insertions: 0,
      deletions: 0,
      dirtyActiveCheckout,
      canFastForward: false,
      status
    }
  }

  private async resolveSourceTip(
    repoPath: string,
    branchName: string,
    worktreePath: string | null
  ): Promise<string> {
    if (await this.refExists(repoPath, `refs/heads/${branchName}`)) {
      return (await this.gitOk(repoPath, ['rev-parse', `refs/heads/${branchName}`])).trim()
    }
    if (worktreePath && fs.existsSync(worktreePath)) {
      return (await this.gitOk(worktreePath, ['rev-parse', 'HEAD'])).trim()
    }
    throw new Error(`Could not resolve commit for branch "${branchName}".`)
  }

  /**
   * Pure non-mutating conflict check using `git merge-tree --write-tree`.
   * Falls back to merge-base file overlap on older git versions.
   */
  private async checkMergeDryRun(
    repoPath: string,
    targetTip: string,
    sourceTip: string
  ): Promise<MergeDryRun> {
    const alreadyMerged = await this.isAncestor(repoPath, sourceTip, targetTip)
    if (alreadyMerged) {
      return { canFastForward: true, alreadyMerged: true, conflictFiles: [] }
    }
    const canFastForward = await this.isAncestor(repoPath, targetTip, sourceTip)
    if (canFastForward) {
      return { canFastForward: true, alreadyMerged: false, conflictFiles: [] }
    }

    const tree = await this.deps.runGit(repoPath, [
      'merge-tree',
      '--write-tree',
      '--name-only',
      '--no-messages',
      targetTip,
      sourceTip
    ])

    if (tree.code === 0 || tree.code === 1) {
      const lines = tree.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      const [treeId, ...conflicted] = lines
      if (tree.code === 1) {
        return {
          canFastForward: false,
          alreadyMerged: false,
          conflictFiles: [...new Set(conflicted)]
        }
      }
      return {
        canFastForward: false,
        alreadyMerged: false,
        conflictFiles: [],
        treeId
      }
    }

    // Older git without `--write-tree`: treat files modified on both sides since merge-base as conflicts.
    const mergeBase = (await this.gitOk(repoPath, ['merge-base', targetTip, sourceTip])).trim()
    const targetFiles = new Set(
      splitZ(
        await this.gitOk(repoPath, [
          'diff',
          '--name-only',
          '-z',
          '--no-renames',
          mergeBase,
          targetTip
        ])
      )
    )
    const sourceFiles = splitZ(
      await this.gitOk(repoPath, [
        'diff',
        '--name-only',
        '-z',
        '--no-renames',
        mergeBase,
        sourceTip
      ])
    )
    const overlap = sourceFiles.filter((file) => targetFiles.has(file))
    return {
      canFastForward: false,
      alreadyMerged: false,
      conflictFiles: overlap
    }
  }

  private async cleanupWorktreeAndBranch(
    repoPath: string,
    opts: {
      worktreePath: string | null
      branchName: string
      targetBranch: string
      activeBranch: string | null
      deleteBranch: boolean
      branchMerged: boolean
    }
  ): Promise<boolean> {
    let worktreeCleaned = true

    if (opts.worktreePath && !sameResolvedPath(opts.worktreePath, repoPath)) {
      const wtPath = opts.worktreePath
      const nested = fs.existsSync(wtPath)
        ? await nestedWorktreesReason((args) => this.gitOk(repoPath, args), wtPath)
        : undefined
      if (nested) {
        recordDiagnostic({
          level: 'warn',
          tag: 'missions',
          msg: 'skipped milestone worktree removal because nested worktrees exist',
          data: { worktreePath: wtPath }
        })
        worktreeCleaned = false
      } else {
        const registered = await this.isWorktreeRegistered(repoPath, wtPath)
        if (registered) {
          const removeRun = await this.deps.runGit(repoPath, [
            'worktree',
            'remove',
            '--force',
            wtPath
          ])
          if (removeRun.code !== 0) {
            recordDiagnostic({
              level: 'warn',
              tag: 'missions',
              msg: 'git worktree remove failed during mission cleanup',
              data: { worktreePath: wtPath, stderr: removeRun.stderr.trim() }
            })
          }
        }
        await this.deps.runGit(repoPath, ['worktree', 'prune'])
        if (fs.existsSync(wtPath) && !(await this.isWorktreeRegistered(repoPath, wtPath))) {
          await rm(wtPath, { recursive: true, force: true })
        }
        worktreeCleaned = !fs.existsSync(wtPath)
      }
    }

    if (
      opts.deleteBranch &&
      opts.branchName &&
      opts.branchName !== opts.targetBranch &&
      opts.branchName !== opts.activeBranch
    ) {
      const exists = await this.refExists(repoPath, `refs/heads/${opts.branchName}`)
      const heldElsewhere = exists
        ? await this.worktreeHoldingBranch(repoPath, opts.branchName)
        : null
      if (exists && !heldElsewhere) {
        const delRun = await this.deps.runGit(repoPath, ['branch', '-d', opts.branchName])
        if (delRun.code !== 0 && (opts.branchMerged || opts.branchName.startsWith('mission/'))) {
          await this.deps.runGit(repoPath, ['branch', '-D', opts.branchName])
        }
      }
    }

    return worktreeCleaned
  }

  private async commitWorktreeLeftovers(wtPath: string, message: string): Promise<void> {
    const dirty = await this.dirtyPaths(wtPath)
    if (dirty.length === 0) return

    await this.gitOk(wtPath, ['add', '-A'])
    const staged = (await this.gitOk(wtPath, ['diff', '--cached', '--name-only'])).trim()
    if (!staged) return

    const identity = await this.gitIdentityArgs(wtPath)
    await this.gitOk(wtPath, [...identity, 'commit', '--no-verify', '-m', message])
  }

  private async gitIdentityArgs(cwd: string): Promise<string[]> {
    const email = await this.deps.runGit(cwd, ['config', '--get', 'user.email'])
    if (email.code === 0 && email.stdout.trim()) return []
    return ['-c', 'user.name=Kleron', '-c', 'user.email=kleron@localhost']
  }

  private async gitCommitIdentityEnv(cwd: string): Promise<Record<string, string> | undefined> {
    const email = await this.deps.runGit(cwd, ['config', '--get', 'user.email'])
    if (email.code === 0 && email.stdout.trim()) return undefined
    return {
      GIT_AUTHOR_NAME: 'Kleron',
      GIT_AUTHOR_EMAIL: 'kleron@localhost',
      GIT_COMMITTER_NAME: 'Kleron',
      GIT_COMMITTER_EMAIL: 'kleron@localhost'
    }
  }

  private async gitOk(cwd: string, args: string[], env?: Record<string, string>): Promise<string> {
    const res = await this.deps.runGit(cwd, args, env)
    if (res.code !== 0) {
      throw new Error(`git ${args[0]} failed: ${res.stderr.trim() || `exit ${res.code}`}`)
    }
    return res.stdout
  }

  private async refExists(cwd: string, ref: string): Promise<boolean> {
    return (await this.deps.runGit(cwd, ['rev-parse', '--verify', '--quiet', ref])).code === 0
  }

  private async currentBranch(cwd: string): Promise<string | null> {
    const res = await this.deps.runGit(cwd, ['branch', '--show-current'])
    if (res.code !== 0) return null
    const branch = res.stdout.trim()
    return branch || null
  }

  private async isAncestor(cwd: string, commit: string, of: string): Promise<boolean> {
    const res = await this.deps.runGit(cwd, ['merge-base', '--is-ancestor', commit, of])
    return res.code === 0
  }

  private async dirtyPaths(cwd: string): Promise<string[]> {
    const tokens = splitZ(
      await this.gitOk(cwd, ['status', '--porcelain', '-z', '--untracked-files=all'])
    )
    const linkedRoots = await this.linkedWorktreeRelPaths(cwd)
    const paths: string[] = []
    for (let i = 0; i < tokens.length; i++) {
      const entry = tokens[i]
      const filePath = entry.slice(3)
      if (!this.isInsideLinkedWorktree(filePath, linkedRoots)) {
        paths.push(filePath)
      }
      if (/[RC]/.test(entry.slice(0, 2)) && i + 1 < tokens.length) {
        const nextPath = tokens[++i]
        if (!this.isInsideLinkedWorktree(nextPath, linkedRoots)) {
          paths.push(nextPath)
        }
      }
    }
    return [...new Set(paths)]
  }

  private async linkedWorktreeRelPaths(cwd: string): Promise<string[]> {
    const res = await this.deps.runGit(cwd, ['worktree', 'list', '--porcelain'])
    if (res.code !== 0) return []
    const rootReal = fs.existsSync(cwd) ? fs.realpathSync.native(cwd) : path.resolve(cwd)
    const rels: string[] = []
    for (const match of res.stdout.matchAll(/^worktree (.+)$/gm)) {
      const wt = match[1].trim()
      if (!wt || sameResolvedPath(wt, cwd)) continue
      const wtReal = fs.existsSync(wt) ? fs.realpathSync.native(wt) : path.resolve(wt)
      const rel = path.relative(rootReal, wtReal).split(path.sep).join('/')
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        rels.push(rel.replace(/\/+$/, ''))
      }
    }
    return rels
  }

  private isInsideLinkedWorktree(relPath: string, linkedRoots: readonly string[]): boolean {
    if (linkedRoots.length === 0) return false
    const norm = relPath.replace(/\/+$/, '')
    return linkedRoots.some((wt) => norm === wt || norm.startsWith(`${wt}/`))
  }

  private async unmergedPaths(cwd: string): Promise<string[]> {
    const entries = splitZ(await this.gitOk(cwd, ['ls-files', '--unmerged', '-z']))
    return [...new Set(entries.map((entry) => entry.slice(entry.indexOf('\t') + 1)))]
  }

  private async operationInProgress(cwd: string): Promise<string | undefined> {
    const names = [
      'rebase-apply/applying',
      'rebase-apply',
      'rebase-merge',
      'sequencer/todo',
      'BISECT_LOG'
    ]
    const out = await this.gitOk(cwd, ['rev-parse', ...names.flatMap((n) => ['--git-path', n])])
    const [am, rebaseApply, rebaseMerge, todo, bisectLog] = out
      .trim()
      .split(/\r?\n/)
      .map((p) => path.resolve(cwd, p))
    if (fs.existsSync(am)) return 'am'
    if (fs.existsSync(rebaseApply) || fs.existsSync(rebaseMerge)) return 'rebase'
    for (const [ref, op] of [
      ['MERGE_HEAD', 'merge'],
      ['CHERRY_PICK_HEAD', 'cherry-pick'],
      ['REVERT_HEAD', 'revert']
    ] as const) {
      if (await this.refExists(cwd, ref)) return op
    }
    if (fs.existsSync(todo)) return 'cherry-pick'
    if (fs.existsSync(bisectLog)) return 'bisect'
    return undefined
  }

  private async unfinishedWorktreeOperation(
    wtPath: string
  ): Promise<{ error: string; files: string[] } | undefined> {
    const files = await this.unmergedPaths(wtPath)
    const operation = await this.operationInProgress(wtPath)
    if (operation) {
      return {
        files,
        error: `Milestone worktree has a git ${operation} in progress. Finish or abort it before settling.`
      }
    }
    if (files.length > 0) {
      return {
        files,
        error: `Milestone worktree has unresolved conflicts in ${files.join(', ')}.`
      }
    }
    return undefined
  }

  private async isWorktreeRegistered(repoPath: string, wtPath: string): Promise<boolean> {
    const res = await this.deps.runGit(repoPath, ['worktree', 'list', '--porcelain'])
    if (res.code !== 0) return false
    return [...res.stdout.matchAll(/^worktree (.+)$/gm)].some((m) =>
      sameResolvedPath(m[1].trim(), wtPath)
    )
  }

  private async worktreeHoldingBranch(
    repoPath: string,
    branchName: string
  ): Promise<string | null> {
    const res = await this.deps.runGit(repoPath, ['worktree', 'list', '--porcelain'])
    if (res.code !== 0) return null
    const targetRef = `refs/heads/${branchName}`
    for (const block of res.stdout.trim().split(/\n\n+/)) {
      let wtPath = ''
      let branch = ''
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) wtPath = line.slice('worktree '.length).trim()
        else if (line.startsWith('branch ')) branch = line.slice('branch '.length).trim()
      }
      if (wtPath && branch === targetRef) return wtPath
    }
    return null
  }
}

export const missionSettlementService = new MissionSettlementService()
