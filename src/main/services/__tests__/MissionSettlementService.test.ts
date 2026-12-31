// @vitest-environment node
import { execFileSync } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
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
  recordDiagnostic: () => {},
  createDropRecorder: () => () => {}
}))

import { runMigrations } from '../migrations/MigrationRunner'
import { addMilestone, createMission, getMilestone, getMission } from '../MissionDatabase'
import {
  defaultGitRunner,
  MissionSettlementService,
  type GhRunner,
  type GitRunner
} from '../MissionSettlementService'
import {
  buildMissionWorktreeBranch,
  type MissionChildEvent,
  type MissionSettlementRequest,
  type MissionSettlementResult
} from '../../../shared/missions'
import { missionSettle, setMissionDispatchHooks } from '../../kleron-tools/hub'
import type { KleronToolContext } from '../../kleron-tools/core'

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

function gitSync(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim()
}

function initTempRepo(repoDir: string): void {
  mkdirSync(repoDir, { recursive: true })
  gitSync(repoDir, ['init', '-b', 'main'])
  gitSync(repoDir, ['config', 'user.name', 'Test User'])
  gitSync(repoDir, ['config', 'user.email', 'test@example.com'])
  writeFileSync(join(repoDir, '.gitignore'), '.claude/worktrees/\n', 'utf8')
  writeFileSync(join(repoDir, 'README.md'), '# Demo Repo\n', 'utf8')
  writeFileSync(join(repoDir, 'shared.txt'), 'line 1\nline 2\n', 'utf8')
  gitSync(repoDir, ['add', '-A'])
  gitSync(repoDir, ['commit', '-m', 'chore: initial commit'])
}

function createMissionWorktree(repoDir: string, branchName: string, dirSlug: string): string {
  const wtRoot = join(repoDir, '.claude', 'worktrees')
  mkdirSync(wtRoot, { recursive: true })
  const wtPath = join(wtRoot, dirSlug)
  gitSync(repoDir, ['worktree', 'add', '-b', branchName, wtPath])
  return wtPath
}

describe('MissionSettlementService (real temp git repos)', () => {
  let rootDir: string
  let repoDir: string
  let db: Database.Database
  let broadcasts: Array<{ channel: string; args: unknown[] }>

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'kleron-mission-settle-'))
    repoDir = join(rootDir, 'repo')
    initTempRepo(repoDir)
    db = openTestDb(join(rootDir, 'chat.db'))
    broadcasts = []
  })

  afterEach(() => {
    setMissionDispatchHooks(null)
    try {
      db.close()
    } catch {
      // already closed
    }
    rmSync(rootDir, { recursive: true, force: true })
  })

  function makeService(overrides?: {
    runGit?: GitRunner
    runGh?: GhRunner
  }): MissionSettlementService {
    return new MissionSettlementService({
      getDb: () => db,
      resolveSpaceRepoPath: (spaceId) => (spaceId === 'space-1' ? repoDir : null),
      broadcast: (channel, ...args) => {
        broadcasts.push({ channel, args })
      },
      runGit: overrides?.runGit,
      runGh: overrides?.runGh
    })
  }

  function seedMissionAndMilestone(opts: {
    missionTitle?: string
    milestoneTitle?: string
    branchName: string
    worktreePath: string | null
  }): { mission: ReturnType<typeof createMission>; milestone: ReturnType<typeof addMilestone> } {
    const mission = createMission(db, {
      conversationId: 'hub-conv-1',
      title: opts.missionTitle ?? 'Checkout Redesign',
      status: 'active',
      autoResume: true
    })
    const milestone = addMilestone(db, {
      missionId: mission.id,
      title: opts.milestoneTitle ?? 'Add billing API',
      status: 'done',
      targetKind: 'space',
      spaceId: 'space-1',
      childChatId: 'child-chat-1',
      worktreePath: opts.worktreePath,
      branchName: opts.branchName
    })
    return { mission, milestone }
  }

  it('inspects a milestone worktree read-only with diffstat and non-mutating conflict detection', async () => {
    const branch = buildMissionWorktreeBranch('Checkout Redesign', 'Add billing API')
    const wtPath = createMissionWorktree(
      repoDir,
      branch,
      'mission-checkout-redesign-add-billing-api'
    )
    writeFileSync(
      join(wtPath, 'billing.ts'),
      'export const tax = 0.2\nexport const fee = 5\n',
      'utf8'
    )
    gitSync(wtPath, ['add', 'billing.ts'])
    gitSync(wtPath, ['commit', '-m', 'feat: add billing module'])

    const { mission, milestone } = seedMissionAndMilestone({
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService()

    const result = await service.inspectMilestoneWorktree({
      missionId: mission.id,
      milestoneId: milestone.id
    })

    expect(result.ok).toBe(true)
    expect(result.mode).toBe('inspect')
    expect(result.summary).toMatchObject({
      milestoneId: milestone.id,
      missionId: mission.id,
      spaceId: 'space-1',
      branchName: branch,
      worktreePath: wtPath,
      targetBranch: 'main',
      commitCount: 1,
      filesChanged: 1,
      insertions: 2,
      deletions: 0,
      dirtyActiveCheckout: false,
      canFastForward: true,
      status: 'unsettled'
    })
    expect(result.summary?.conflictFiles).toBeUndefined()
    expect(gitSync(repoDir, ['status', '--porcelain'])).toBe('')
  })

  it('merges a clean mission worktree into target branch and cleans up worktree + temp branch', async () => {
    const branch = buildMissionWorktreeBranch('Checkout Redesign', 'Add billing API')
    const wtPath = createMissionWorktree(
      repoDir,
      branch,
      'mission-checkout-redesign-add-billing-api'
    )

    // Advance main on an unrelated file so a real 3-way clean merge is exercised.
    writeFileSync(join(repoDir, 'notes.txt'), 'main branch note\n', 'utf8')
    gitSync(repoDir, ['add', 'notes.txt'])
    gitSync(repoDir, ['commit', '-m', 'docs: add notes on main'])

    // Add work in the mission worktree.
    writeFileSync(join(wtPath, 'billing.ts'), 'export const currency = "USD"\n', 'utf8')
    gitSync(wtPath, ['add', 'billing.ts'])
    gitSync(wtPath, ['commit', '-m', 'feat: add billing currency'])

    const { mission, milestone } = seedMissionAndMilestone({
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService()

    const result = await service.mergeMilestoneWorktree({
      missionId: mission.id,
      milestoneId: milestone.id
    })

    expect(result.ok).toBe(true)
    expect(result.mode).toBe('merge')
    expect(result.status).toBe('merged')
    expect(result.cleanedUp).toBe(true)
    expect(result.summary?.worktreePath).toBeNull()

    // Merged commit landed on main.
    expect(readFileSync(join(repoDir, 'billing.ts'), 'utf8')).toContain('currency = "USD"')
    expect(readFileSync(join(repoDir, 'notes.txt'), 'utf8')).toContain('main branch note')
    expect(gitSync(repoDir, ['status', '--porcelain'])).toBe('')

    // Worktree directory and temporary branch ref are both removed.
    expect(existsSync(wtPath)).toBe(false)
    expect(gitSync(repoDir, ['branch', '--list', branch])).toBe('')

    // Milestone record updated in SQLite.
    const updated = getMilestone(db, milestone.id)
    expect(updated?.settlementStatus).toBe('merged')
    expect(updated?.worktreePath).toBeNull()
    expect(updated?.error).toBeNull()
  })

  it('escalates merge conflicts to Needs-You while leaving the active checkout 100% untouched', async () => {
    const branch = buildMissionWorktreeBranch('Conflict Demo', 'Edit shared file')
    const wtPath = createMissionWorktree(repoDir, branch, 'mission-conflict-demo-edit-shared-file')

    // Conflicting change on main.
    writeFileSync(join(repoDir, 'shared.txt'), 'main version line 1\nline 2\n', 'utf8')
    gitSync(repoDir, ['add', 'shared.txt'])
    gitSync(repoDir, ['commit', '-m', 'feat: main edit to shared.txt'])

    // Conflicting change in milestone worktree.
    writeFileSync(join(wtPath, 'shared.txt'), 'mission version line 1\nline 2\n', 'utf8')
    gitSync(wtPath, ['add', 'shared.txt'])
    gitSync(wtPath, ['commit', '-m', 'feat: mission edit to shared.txt'])

    const headBefore = gitSync(repoDir, ['rev-parse', 'HEAD'])
    const { mission, milestone } = seedMissionAndMilestone({
      missionTitle: 'Conflict Demo',
      milestoneTitle: 'Edit shared file',
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService()

    const result = await service.mergeMilestoneWorktree({
      missionId: mission.id,
      milestoneId: milestone.id
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('conflict')
    expect(result.cleanedUp).toBe(false)
    expect(result.conflict).toEqual({
      files: ['shared.txt'],
      reason: 'merge-conflict',
      activeCheckoutUntouched: true
    })

    // Active checkout is 100% untouched.
    expect(gitSync(repoDir, ['status', '--porcelain'])).toBe('')
    expect(gitSync(repoDir, ['rev-parse', 'HEAD'])).toBe(headBefore)
    expect(readFileSync(join(repoDir, 'shared.txt'), 'utf8')).toBe('main version line 1\nline 2\n')
    expect(existsSync(wtPath)).toBe(true)

    // Milestone transitioned to needs-you + conflict; mission auto-resume paused.
    const updatedMilestone = getMilestone(db, milestone.id)
    expect(updatedMilestone?.status).toBe('needs-you')
    expect(updatedMilestone?.settlementStatus).toBe('conflict')
    expect(updatedMilestone?.error).toContain('shared.txt')

    const updatedMission = getMission(db, mission.id)
    expect(updatedMission?.autoResume).toBe(false)
    expect(updatedMission?.pauseReason).toBe('merge-conflict')

    // Emitted mission:event with kind: 'needs-you'.
    const events = broadcasts
      .filter((b) => b.channel === 'mission:event')
      .map((b) => b.args[0] as MissionChildEvent)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      missionId: mission.id,
      milestoneId: milestone.id,
      kind: 'needs-you',
      autoResumePaused: true,
      pauseReason: 'merge-conflict',
      shouldQueueNextTurn: false
    })
  })

  it('refuses to overwrite a dirty active checkout and escalates to Needs-You', async () => {
    const branch = buildMissionWorktreeBranch('Dirty Guard', 'Safe work')
    const wtPath = createMissionWorktree(repoDir, branch, 'mission-dirty-guard-safe-work')

    writeFileSync(join(wtPath, 'new-feature.ts'), 'export const ok = true\n', 'utf8')
    gitSync(wtPath, ['add', 'new-feature.ts'])
    gitSync(wtPath, ['commit', '-m', 'feat: add new feature'])

    // Dirty the user's active checkout with both tracked edit and untracked file.
    writeFileSync(join(repoDir, 'README.md'), '# Uncommitted local edit\n', 'utf8')
    writeFileSync(join(repoDir, 'scratch.tmp'), 'user wip\n', 'utf8')
    const statusBefore = gitSync(repoDir, ['status', '--porcelain', '--untracked-files=all'])
    const headBefore = gitSync(repoDir, ['rev-parse', 'HEAD'])

    const { mission, milestone } = seedMissionAndMilestone({
      missionTitle: 'Dirty Guard',
      milestoneTitle: 'Safe work',
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService()

    const result = await service.mergeMilestoneWorktree({
      missionId: mission.id,
      milestoneId: milestone.id
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('conflict')
    expect(result.cleanedUp).toBe(false)
    expect(result.conflict?.reason).toBe('dirty-active-checkout')
    expect(result.conflict?.activeCheckoutUntouched).toBe(true)
    expect(result.conflict?.files).toEqual(expect.arrayContaining(['README.md', 'scratch.tmp']))

    // Active checkout is completely untouched.
    expect(gitSync(repoDir, ['status', '--porcelain', '--untracked-files=all'])).toBe(statusBefore)
    expect(gitSync(repoDir, ['rev-parse', 'HEAD'])).toBe(headBefore)
    expect(readFileSync(join(repoDir, 'README.md'), 'utf8')).toBe('# Uncommitted local edit\n')
    expect(readFileSync(join(repoDir, 'scratch.tmp'), 'utf8')).toBe('user wip\n')

    const updatedMilestone = getMilestone(db, milestone.id)
    expect(updatedMilestone?.status).toBe('needs-you')
    expect(updatedMilestone?.settlementStatus).toBe('conflict')

    const events = broadcasts
      .filter((b) => b.channel === 'mission:event')
      .map((b) => b.args[0] as MissionChildEvent)
    expect(events).toHaveLength(1)
    expect(events[0].kind).toBe('needs-you')
    expect(events[0].pauseReason).toBe('dirty-active-checkout')
  })

  it('pushes branch, creates a PR via gh, records prUrl, and removes local worktree', async () => {
    const branch = buildMissionWorktreeBranch('Launch Prep', 'Update docs')
    const wtPath = createMissionWorktree(repoDir, branch, 'mission-launch-prep-update-docs')

    writeFileSync(join(wtPath, 'CHANGELOG.md'), '# Changelog\n- Added feature\n', 'utf8')
    gitSync(wtPath, ['add', 'CHANGELOG.md'])
    gitSync(wtPath, ['commit', '-m', 'docs: update changelog'])

    const pushCalls: string[][] = []
    const ghCalls: Array<{ args: string[]; cwd?: string }> = []

    const runGit: GitRunner = async (cwd, args, env) => {
      if (args[0] === 'push') {
        pushCalls.push(args)
        return { code: 0, stdout: 'Branch set up to track origin', stderr: '' }
      }
      return defaultGitRunner(cwd, args, env)
    }
    const runGh: GhRunner = async (args, cwd) => {
      ghCalls.push({ args, cwd })
      return 'https://github.com/acme/kleron/pull/42\n'
    }

    const { mission, milestone } = seedMissionAndMilestone({
      missionTitle: 'Launch Prep',
      milestoneTitle: 'Update docs',
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService({ runGit, runGh })

    const result = await service.openMilestonePr({
      missionId: mission.id,
      milestoneId: milestone.id,
      prTitle: 'docs: update changelog for launch'
    })

    expect(result.ok).toBe(true)
    expect(result.mode).toBe('pr')
    expect(result.status).toBe('pr-opened')
    expect(result.prUrl).toBe('https://github.com/acme/kleron/pull/42')
    expect(result.cleanedUp).toBe(true)

    expect(pushCalls).toEqual([['push', '-u', 'origin', branch]])
    expect(ghCalls).toHaveLength(1)
    expect(ghCalls[0].args).toEqual(
      expect.arrayContaining([
        'pr',
        'create',
        '--base',
        'main',
        '--head',
        branch,
        '--title',
        'docs: update changelog for launch'
      ])
    )

    // Local worktree removed, branch ref left intact.
    expect(existsSync(wtPath)).toBe(false)
    expect(gitSync(repoDir, ['branch', '--list', branch])).toContain(branch)

    // Persisted in SQLite.
    const updated = getMilestone(db, milestone.id)
    expect(updated?.settlementStatus).toBe('pr-opened')
    expect(updated?.worktreePath).toBeNull()
    expect(updated?.summary).toContain('https://github.com/acme/kleron/pull/42')
  })

  it('keeps the worktree intact if push or gh pr create fails', async () => {
    const branch = buildMissionWorktreeBranch('PR Failure', 'No remote')
    const wtPath = createMissionWorktree(repoDir, branch, 'mission-pr-failure-no-remote')
    writeFileSync(join(wtPath, 'file.txt'), 'change\n', 'utf8')
    gitSync(wtPath, ['add', 'file.txt'])
    gitSync(wtPath, ['commit', '-m', 'feat: change'])

    const { mission, milestone } = seedMissionAndMilestone({
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService({
      runGit: async (cwd, args, env) => {
        if (args[0] === 'push') {
          return {
            code: 128,
            stdout: '',
            stderr: "fatal: 'origin' does not appear to be a git repository"
          }
        }
        return defaultGitRunner(cwd, args, env)
      }
    })

    const result = await service.openMilestonePr({
      missionId: mission.id,
      milestoneId: milestone.id
    })

    expect(result.ok).toBe(false)
    expect(result.cleanedUp).toBe(false)
    expect(result.error).toContain('origin')
    expect(existsSync(wtPath)).toBe(true)
  })

  it('cleans up worktree and temporary branch idempotently even if already removed', async () => {
    const branch = buildMissionWorktreeBranch('Cleanup Test', 'Temp branch')
    const wtPath = createMissionWorktree(repoDir, branch, 'mission-cleanup-test-temp-branch')

    const { mission, milestone } = seedMissionAndMilestone({
      branchName: branch,
      worktreePath: wtPath
    })
    const service = makeService()

    const first = await service.cleanupMilestoneWorktree({
      missionId: mission.id,
      milestoneId: milestone.id
    })
    expect(first).toEqual({
      ok: true,
      mode: 'cleanup',
      status: 'cleaned',
      cleanedUp: true
    })
    expect(existsSync(wtPath)).toBe(false)
    expect(gitSync(repoDir, ['branch', '--list', branch])).toBe('')
    expect(getMilestone(db, milestone.id)?.settlementStatus).toBe('cleaned')
    expect(getMilestone(db, milestone.id)?.worktreePath).toBeNull()

    // Second call is completely safe and idempotent.
    const second = await service.cleanupMilestoneWorktree({
      missionId: mission.id,
      milestoneId: milestone.id
    })
    expect(second).toEqual({
      ok: true,
      mode: 'cleanup',
      status: 'cleaned',
      cleanedUp: true
    })
  })

  it('gates mutating kleron_mission_settle modes behind explicit user approval while inspect stays read-only', async () => {
    const calls: MissionSettlementRequest[] = []
    setMissionDispatchHooks({
      resolveWorktreeBranch: () => 'mission/a/b',
      dispatchFamiliarMilestone: async () => {
        throw new Error('unused')
      },
      settleMilestone: async (input): Promise<MissionSettlementResult> => {
        calls.push(input)
        return {
          ok: true,
          mode: input.mode,
          status: input.mode === 'merge' ? 'merged' : 'unsettled',
          summary: {
            milestoneId: input.milestoneId,
            missionId: input.missionId,
            spaceId: 'space-1',
            branchName: 'mission/demo/step-1',
            worktreePath: '/tmp/wt',
            targetBranch: 'main',
            commitCount: 2,
            filesChanged: 3,
            insertions: 20,
            deletions: 5,
            dirtyActiveCheckout: false,
            canFastForward: true,
            status: 'unsettled'
          }
        }
      }
    })

    const decisionCalls: Array<{ toolName: string; message: string }> = []
    const makeCtx = (behavior: 'allow' | 'deny'): KleronToolContext => ({
      conversationId: 'hub-conv-1',
      brand: 'claude',
      hub: true,
      emit: () => {},
      requestDecision: async (req) => {
        decisionCalls.push({ toolName: req.toolName, message: req.message })
        return {
          requestId: 'req-1',
          behavior,
          message: behavior === 'deny' ? 'not yet' : undefined
        }
      }
    })

    // 1. Inspect does NOT ask for approval.
    const inspectOut = await missionSettle.handler(
      { missionId: 'm1', milestoneId: 'ms1', mode: 'inspect' },
      makeCtx('deny')
    )
    expect(inspectOut.isError).toBe(false)
    expect(decisionCalls).toHaveLength(0)
    expect(calls.map((c) => c.mode)).toEqual(['inspect'])

    // 2. Merge asks for approval; denial blocks the mutating settle call.
    calls.length = 0
    const deniedMerge = await missionSettle.handler(
      { missionId: 'm1', milestoneId: 'ms1', mode: 'merge' },
      makeCtx('deny')
    )
    expect(deniedMerge.isError).toBe(true)
    expect(deniedMerge.content).toContain('declined')
    expect(decisionCalls).toHaveLength(1)
    expect(decisionCalls[0].toolName).toBe('kleron_mission_settle')
    // Only the read-only preview inspect ran; no mutating 'merge' call executed.
    expect(calls.map((c) => c.mode)).toEqual(['inspect'])

    // 3. Approval allows the mutating settle call to run.
    calls.length = 0
    decisionCalls.length = 0
    const allowedMerge = await missionSettle.handler(
      { missionId: 'm1', milestoneId: 'ms1', mode: 'merge' },
      makeCtx('allow')
    )
    expect(allowedMerge.isError).toBe(false)
    expect(decisionCalls).toHaveLength(1)
    expect(calls.map((c) => c.mode)).toEqual(['inspect', 'merge'])
  })
})
