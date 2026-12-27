import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  wtRoot: '',
  wtGitDir: '',
  wtCommonDir: '',
  bindings: new Map<string, string>(),
  blockShellChecks: true
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => join(tmpdir(), `kleron-squad-checks-electron-${name}`),
    isPackaged: false
  }
}))

vi.mock('../squadHooks', () => ({
  squadWorktreeOf: (cwd: string | undefined) =>
    cwd && cwd === h.wtRoot
      ? {
          familiar: 'pip',
          chain: '',
          root: h.wtRoot,
          gitDir: h.wtGitDir,
          commonDir: h.wtCommonDir
        }
      : null
}))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => (key === 'kanban.blockShellChecks' ? h.blockShellChecks : undefined)
  }
}))

vi.mock('../../../services/TaskWorktreeService', () => ({
  getBindingForConversation: (pmRoot: string, conversationId: string) => {
    const taskId = h.bindings.get(`${pmRoot}::${conversationId}`)
    return taskId
      ? { taskId, worktreeId: 'wt-1', conversationId, createdAt: '2026-01-01T00:00:00Z' }
      : null
  }
}))

vi.mock('../../../services/chatDbRouting', () => ({
  chatDbRouter: { isHubChat: () => false, spaceRootOf: () => undefined }
}))

vi.mock('../../../services/projectState', () => ({
  getPmRoot: () => null,
  pmRootOfLiveRoot: () => null
}))

import { squadToolGateFor } from '../squadGate'

describe('squadToolGateFor — C7 shell check guard', () => {
  let root: string
  let pmRoot: string
  let worktreeDir: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'kleron-squad-checks-'))
    pmRoot = join(root, 'pm-root')
    worktreeDir = join(root, 'worktree')
    mkdirSync(join(pmRoot, '.kleron'), { recursive: true })
    mkdirSync(join(worktreeDir, '.kleron'), { recursive: true })
    mkdirSync(join(root, '.git', 'worktrees', 'wt-1'), { recursive: true })
    // Put configured checks ONLY in pmRoot, with a different (unused) file in worktreeDir
    // to prove `.kleron/checks.json` is resolved from pmRoot, not the worktree cwd.
    writeFileSync(
      join(pmRoot, '.kleron', 'checks.json'),
      JSON.stringify({
        version: 1,
        checks: [
          { name: 'lint', command: 'npm run lint' },
          { name: 'test', command: 'npm run test:run -- --reporter=json' }
        ]
      })
    )
    writeFileSync(
      join(worktreeDir, '.kleron', 'checks.json'),
      JSON.stringify({
        version: 1,
        checks: [{ name: 'stale', command: 'npm run stale-worktree-only' }]
      })
    )
    h.wtRoot = worktreeDir
    h.wtGitDir = join(root, '.git', 'worktrees', 'wt-1')
    h.wtCommonDir = join(root, '.git')
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  beforeEach(() => {
    h.bindings.clear()
    h.blockShellChecks = true
  })

  it('resolves checks.json from pmRoot (not worktree cwd) and tracks dynamic card binding', () => {
    const gate = squadToolGateFor(worktreeDir, 'claude', {
      conversationId: 'fam-conv-1',
      pmRoot
    })
    expect(gate).toBeDefined()

    // Unbound initially → allowed
    expect(gate!.decide({ tool: 'Bash', input: { command: 'npm run lint' } }).allow).toBe(true)

    // Bind card mid-session → pmRoot check blocked, worktree-only check ignored, narrowed test allowed
    h.bindings.set(`${pmRoot}::fam-conv-1`, 'card-1')
    const blocked = gate!.decide({ tool: 'Bash', input: { command: 'npm run lint' } })
    expect(blocked.allow).toBe(false)
    expect(blocked.reason).toContain('kleron_run_checks')
    expect(blocked.reason).toContain('kleron_task_in_review')

    expect(
      gate!.decide({ tool: 'Bash', input: { command: 'npm run stale-worktree-only' } }).allow
    ).toBe(true)
    expect(
      gate!.decide({ tool: 'Bash', input: { command: 'npm run test:run -- src/a.test.ts' } }).allow
    ).toBe(true)

    // Unbind card mid-session → allowed again
    h.bindings.delete(`${pmRoot}::fam-conv-1`)
    expect(gate!.decide({ tool: 'Bash', input: { command: 'npm run lint' } }).allow).toBe(true)
  })
})
