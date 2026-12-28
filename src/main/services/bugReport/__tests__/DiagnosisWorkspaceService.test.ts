// @vitest-environment node
import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'
import {
  buildDiagnosisFixPrompt,
  buildReadOnlyDiagnosisPrompt,
  DIAGNOSIS_PR_DISCLOSURE_FOOTER,
  diagnosisBranchName,
  ensurePrDisclosureAndLink,
  extractIssueNumberFromText
} from '@shared/bugReport'
import {
  DiagnosisWorkspaceService,
  parseGitHubRemoteSlug,
  type DiagnosisWorkspaceDeps
} from '../DiagnosisWorkspaceService'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function createMockService(overrides: Partial<DiagnosisWorkspaceDeps> = {}) {
  const runGh = vi.fn<DiagnosisWorkspaceDeps['runGh']>(async (args) => {
    if (args[0] === 'auth' && args[1] === 'status') {
      return 'github.com\n  ✓ Logged in to github.com account octocat (keyring)'
    }
    return ''
  })
  const gitRaw = vi.fn<DiagnosisWorkspaceDeps['gitRaw']>(async () => '')
  const isGitWorkTree = vi.fn<DiagnosisWorkspaceDeps['isGitWorkTree']>(async () => true)
  const createWorktree = vi.fn<DiagnosisWorkspaceDeps['createWorktree']>(async (opts) => ({
    id: `fix-issue-42`,
    branch: opts.branchName ?? 'fix/issue-42',
    path: path.join(opts.folderPath ?? opts.projectPath, '.claude', 'worktrees', 'fix-issue-42'),
    status: 'running',
    agentLabel: opts.agentLabel,
    terminalId: opts.terminalId,
    createdAt: '2026-12-11T00:00:00.000Z'
  }))
  const pathExists = vi.fn<DiagnosisWorkspaceDeps['pathExists']>(() => false)
  const readTextFile = vi.fn<DiagnosisWorkspaceDeps['readTextFile']>(async () => '{}')
  const mkdirRecursive = vi.fn<DiagnosisWorkspaceDeps['mkdirRecursive']>(async () => {})
  const rmRecursive = vi.fn<DiagnosisWorkspaceDeps['rmRecursive']>(async () => {})

  const service = new DiagnosisWorkspaceService({
    runGh,
    gitRaw,
    isGitWorkTree,
    createWorktree,
    getUserDataPath: () => '/tmp/kleron-userdata',
    getConfiguredRepo: () => 'thoughtreactordm/kleron',
    getConfiguredLocalRepoPath: () => '',
    pathExists,
    readTextFile,
    mkdirRecursive,
    rmRecursive,
    ...overrides
  })

  return {
    service,
    runGh: (overrides.runGh ?? runGh) as typeof runGh,
    gitRaw: (overrides.gitRaw ?? gitRaw) as typeof gitRaw,
    isGitWorkTree: (overrides.isGitWorkTree ?? isGitWorkTree) as typeof isGitWorkTree,
    createWorktree: (overrides.createWorktree ?? createWorktree) as typeof createWorktree,
    pathExists: (overrides.pathExists ?? pathExists) as typeof pathExists,
    readTextFile: (overrides.readTextFile ?? readTextFile) as typeof readTextFile,
    mkdirRecursive: (overrides.mkdirRecursive ?? mkdirRecursive) as typeof mkdirRecursive,
    rmRecursive: (overrides.rmRecursive ?? rmRecursive) as typeof rmRecursive
  }
}

describe('shared bugReport diagnosis helpers', () => {
  it('formats canonical diagnosis branch names', () => {
    expect(diagnosisBranchName(42)).toBe('fix/issue-42')
    expect(diagnosisBranchName(0)).toBe('fix/issue-unknown')
    expect(diagnosisBranchName(-5)).toBe('fix/issue-unknown')
  })

  it('extracts issue numbers preferring repo-scoped GitHub URLs', () => {
    const text = [
      'Mentioned issue #12 earlier.',
      'Created https://github.com/thoughtreactordm/kleron/issues/142',
      'Also saw #999 in logs.'
    ].join('\n')
    expect(extractIssueNumberFromText(text, 'thoughtreactordm/kleron')).toBe(142)
    expect(extractIssueNumberFromText('Filed issue #77 successfully.')).toBe(77)
    expect(extractIssueNumberFromText('No issue numbers here.')).toBeNull()
  })

  it('ensures Fixes #N and disclosure footer without duplicating either', () => {
    const first = ensurePrDisclosureAndLink('Fixed null dereference.', 42)
    expect(first).toContain('Fixes #42')
    expect(first).toContain(DIAGNOSIS_PR_DISCLOSURE_FOOTER)

    const second = ensurePrDisclosureAndLink(first, 42)
    expect(second.match(/Fixes #42/g)).toHaveLength(1)
    expect(second.match(new RegExp(DIAGNOSIS_PR_DISCLOSURE_FOOTER, 'g'))).toHaveLength(1)
  })

  it('builds Stage 1 read-only diagnosis prompt for local repo vs gh api', () => {
    const localPrompt = buildReadOnlyDiagnosisPrompt({
      repo: 'thoughtreactordm/kleron',
      issueNumber: 42,
      localRepoPath: '/dev/kleron',
      localRepoSource: 'setting'
    })
    expect(localPrompt).toContain('Read-only only')
    expect(localPrompt).toContain('/dev/kleron')
    expect(localPrompt).toContain('gh issue comment 42 --repo thoughtreactordm/kleron')

    const remotePrompt = buildReadOnlyDiagnosisPrompt({
      repo: 'thoughtreactordm/kleron',
      issueNumber: null,
      localRepoPath: null,
      localRepoSource: 'none'
    })
    expect(remotePrompt).toContain('gh api')
    expect(remotePrompt).toContain('Read-only only')
  })

  it('builds Stage 2 fix prompt with verification commands and explicit stop before push/PR', () => {
    const prompt = buildDiagnosisFixPrompt({
      repo: 'thoughtreactordm/kleron',
      issueNumber: 42,
      workspacePath: '/tmp/kleron-userdata/diagnosis-workspaces/issue-42',
      branch: 'fix/issue-42',
      source: 'fork-clone',
      diagnosisSummary: 'Root cause in WikiEditView'
    })
    expect(prompt).toContain('fix/issue-42')
    expect(prompt).toContain('npm run lint && npm run typecheck')
    expect(prompt).toContain('Do NOT run `git push` or `gh pr create`')
    expect(prompt).toContain('Root cause in WikiEditView')
  })
})

describe('parseGitHubRemoteSlug', () => {
  it('parses HTTPS and SSH GitHub URLs', () => {
    expect(parseGitHubRemoteSlug('https://github.com/thoughtreactordm/kleron.git')).toBe(
      'thoughtreactordm/kleron'
    )
    expect(parseGitHubRemoteSlug('git@github.com:octocat/kleron.git')).toBe('octocat/kleron')
    expect(parseGitHubRemoteSlug('https://gitlab.com/acme/repo.git')).toBeNull()
  })
})

describe('DiagnosisWorkspaceService', () => {
  it('reports authenticated gh status with parsed login', async () => {
    const { service } = createMockService()
    const status = await service.checkGhAuth()
    expect(status).toEqual({ available: true, authenticated: true, login: 'octocat' })
  })

  it('reports actionable error when gh is missing (ENOENT) or unauthenticated', async () => {
    const enoent = Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' })
    const missing = createMockService({
      runGh: vi.fn(async () => {
        throw new Error('gh auth status failed: the GitHub CLI (gh) is not installed', {
          cause: enoent
        })
      })
    })
    const missingRes = await missing.service.checkGhAuth()
    expect(missingRes.available).toBe(false)
    expect(missingRes.authenticated).toBe(false)
    expect(missingRes.error).toContain('gh auth login')

    const unauth = createMockService({
      runGh: vi.fn(async () => {
        throw new Error('gh auth status failed: You are not logged into any GitHub hosts.', {
          cause: Object.assign(new Error('exit 1'), {
            stderr: 'You are not logged into any GitHub hosts.'
          })
        })
      })
    })
    const unauthRes = await unauth.service.checkGhAuth()
    expect(unauthRes.available).toBe(true)
    expect(unauthRes.authenticated).toBe(false)
    expect(unauthRes.error).toContain('gh auth login')
  })

  it('detects configured local Kleron repo first, then current space, else none', async () => {
    const { service } = createMockService({
      getConfiguredLocalRepoPath: () => '/dev/kleron',
      pathExists: (p) => p === '/dev/kleron',
      gitRaw: async (_cwd, args) =>
        args[0] === 'remote' ? 'origin\thttps://github.com/thoughtreactordm/kleron.git (fetch)' : ''
    })

    const env = await service.inspectEnvironment({ issueNumber: 42 })
    expect(env.source).toBe('setting')
    expect(env.localRepoPath).toBe(path.resolve('/dev/kleron'))
    expect(env.plannedBranch).toBe('fix/issue-42')
    expect(env.plannedLocalWorktreePath).toBe(
      path.join(path.resolve('/dev/kleron'), '.claude', 'worktrees', 'fix-issue-42')
    )
    expect(env.plannedForkClonePath).toBe(
      path.join('/tmp/kleron-userdata', 'diagnosis-workspaces', 'issue-42')
    )

    const currentSpace = createMockService({
      pathExists: (p) => p === '/space/kleron' || p === path.join('/space/kleron', 'package.json'),
      readTextFile: async () => JSON.stringify({ name: 'kleron' })
    })
    const env2 = await currentSpace.service.inspectEnvironment({
      issueNumber: 7,
      workspacePaths: ['/space/kleron']
    })
    expect(env2.source).toBe('current-space')
    expect(env2.localRepoPath).toBe(path.resolve('/space/kleron'))
  })

  it('refuses to prepare a workspace without explicit user confirmation', async () => {
    const { service, runGh, createWorktree } = createMockService()
    await expect(service.prepareWorkspace({ issueNumber: 42, confirmed: false })).rejects.toThrow(
      /Explicit user confirmation is required/i
    )
    expect(runGh).not.toHaveBeenCalled()
    expect(createWorktree).not.toHaveBeenCalled()
  })

  it('reuses a local Kleron repo by creating a fix/issue-<N> worktree', async () => {
    const { service, createWorktree } = createMockService({
      getConfiguredLocalRepoPath: () => '/dev/kleron',
      pathExists: (p) => p === '/dev/kleron',
      gitRaw: async (_cwd, args) =>
        args[0] === 'remote'
          ? 'origin\thttps://github.com/octocat/kleron.git (push)\nupstream\thttps://github.com/thoughtreactordm/kleron.git (fetch)'
          : ''
    })

    const handle = await service.prepareWorkspace({ issueNumber: 42, confirmed: true })
    expect(createWorktree).toHaveBeenCalledWith(
      expect.objectContaining({
        folderPath: path.resolve('/dev/kleron'),
        branchName: 'fix/issue-42'
      })
    )
    expect(handle.source).toBe('local-worktree')
    expect(handle.branch).toBe('fix/issue-42')
    expect(handle.pushRemote).toBe('origin')
    expect(handle.forkOwner).toBe('octocat')
  })

  it('forks and clones into <userData>/diagnosis-workspaces/issue-<N> when no local repo exists', async () => {
    const { service, runGh, gitRaw, mkdirRecursive } = createMockService()
    const handle = await service.prepareWorkspace({ issueNumber: 42, confirmed: true })

    const expectedDir = path.join('/tmp/kleron-userdata', 'diagnosis-workspaces', 'issue-42')
    expect(mkdirRecursive).toHaveBeenCalledWith(
      path.join('/tmp/kleron-userdata', 'diagnosis-workspaces')
    )
    expect(runGh).toHaveBeenCalledWith(
      ['repo', 'fork', 'thoughtreactordm/kleron', '--clone', '--', expectedDir],
      path.join('/tmp/kleron-userdata', 'diagnosis-workspaces'),
      undefined,
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
    expect(gitRaw).toHaveBeenCalledWith(expectedDir, ['checkout', '-b', 'fix/issue-42'])
    expect(handle).toMatchObject({
      issueNumber: 42,
      repo: 'thoughtreactordm/kleron',
      workspacePath: expectedDir,
      branch: 'fix/issue-42',
      source: 'fork-clone',
      pushRemote: 'origin',
      forkOwner: 'octocat'
    })
  })

  it('computes a diff summary with files, line counts, and untracked files', async () => {
    const ws = path.resolve('/tmp/kleron-userdata/diagnosis-workspaces/issue-42')
    const { service } = createMockService({
      pathExists: (p) => p === ws,
      gitRaw: async (_cwd, args) => {
        if (args[0] === 'rev-parse') return 'fix/issue-42\n'
        if (args[0] === 'merge-base') return 'abc1234\n'
        if (args[0] === 'status') return '?? src/new.ts\n'
        if (args[0] === 'rev-list') return '1\n'
        if (args[0] === 'diff' && args[1] === '--numstat') return '12\t3\tsrc/app.ts\n'
        if (args[0] === 'diff' && args[1] === '--name-status') return 'M\tsrc/app.ts\n'
        if (args[0] === 'diff' && args[1] === '--stat') return ' src/app.ts | 15 +++++++----\n'
        if (args[0] === 'diff') return 'diff --git a/src/app.ts b/src/app.ts\n+fixed\n'
        return ''
      }
    })

    const summary = await service.getDiffSummary(ws)
    expect(summary.branch).toBe('fix/issue-42')
    expect(summary.aheadCommits).toBe(1)
    expect(summary.clean).toBe(false)
    expect(summary.uncommittedCount).toBe(1)
    expect(summary.totalAdditions).toBe(12)
    expect(summary.totalDeletions).toBe(3)
    expect(summary.files).toEqual([
      { path: 'src/app.ts', status: 'M', additions: 12, deletions: 3 },
      { path: 'src/new.ts', status: '?', additions: 0, deletions: 0 }
    ])
  })

  it('refuses to push or open a Draft PR without explicit user approval or when dirty', async () => {
    const ws = path.resolve('/tmp/kleron-userdata/diagnosis-workspaces/issue-42')
    const { service, runGh, gitRaw } = createMockService({
      pathExists: (p) => p === ws
    })

    await expect(
      service.pushAndCreateDraftPr({
        workspacePath: ws,
        branch: 'fix/issue-42',
        repo: 'thoughtreactordm/kleron',
        issueNumber: 42,
        title: 'fix: handle null root',
        body: 'Summary',
        approved: false
      })
    ).rejects.toThrow(/Explicit user approval is required/i)
    expect(runGh).not.toHaveBeenCalled()
    expect(gitRaw).not.toHaveBeenCalled()

    const dirty = createMockService({
      pathExists: (p) => p === ws,
      gitRaw: async (_cwd, args) => {
        if (args[0] === 'rev-parse') return 'fix/issue-42\n'
        if (args[0] === 'merge-base') return 'abc1234\n'
        if (args[0] === 'status') return ' M src/app.ts\n'
        if (args[0] === 'rev-list') return '1\n'
        return ''
      }
    })

    await expect(
      dirty.service.pushAndCreateDraftPr({
        workspacePath: ws,
        branch: 'fix/issue-42',
        repo: 'thoughtreactordm/kleron',
        issueNumber: 42,
        title: 'fix: handle null root',
        body: 'Summary',
        approved: true
      })
    ).rejects.toThrow(/uncommitted change/i)
  })

  it('pushes to fork and creates a Draft PR with Fixes #N and disclosure footer on approval', async () => {
    const ws = path.resolve('/tmp/kleron-userdata/diagnosis-workspaces/issue-42')
    const { service, runGh, gitRaw } = createMockService({
      pathExists: (p) => p === ws,
      runGh: vi.fn(async (args) => {
        if (args[0] === 'auth') {
          return 'github.com\n  ✓ Logged in to github.com account octocat (keyring)'
        }
        if (args[0] === 'pr' && args[1] === 'create') {
          return 'https://github.com/thoughtreactordm/kleron/pull/99\n'
        }
        return ''
      }),
      gitRaw: vi.fn(async (_cwd, args) => {
        if (args[0] === 'rev-parse') return 'fix/issue-42\n'
        if (args[0] === 'merge-base') return 'abc1234\n'
        if (args[0] === 'status') return ''
        if (args[0] === 'rev-list') return '1\n'
        if (args[0] === 'remote') return 'origin\thttps://github.com/octocat/kleron.git (push)\n'
        return ''
      })
    })

    const res = await service.pushAndCreateDraftPr({
      workspacePath: ws,
      branch: 'fix/issue-42',
      repo: 'thoughtreactordm/kleron',
      issueNumber: 42,
      title: 'fix: resolve issue #42',
      body: 'Fixed the root cause.',
      pushRemote: 'origin',
      approved: true
    })

    expect(gitRaw).toHaveBeenCalledWith(ws, ['push', '-u', 'origin', 'fix/issue-42'])
    expect(runGh).toHaveBeenCalledWith(
      [
        'pr',
        'create',
        '--draft',
        '--repo',
        'thoughtreactordm/kleron',
        '--head',
        'octocat:fix/issue-42',
        '--title',
        'fix: resolve issue #42',
        '--body-file',
        '-'
      ],
      ws,
      expect.stringContaining('Fixes #42'),
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
    const prCreateCall = runGh.mock.calls.find((c) => c[0][0] === 'pr')
    expect(prCreateCall?.[2]).toContain(DIAGNOSIS_PR_DISCLOSURE_FOOTER)
    expect(res).toEqual({
      prUrl: 'https://github.com/thoughtreactordm/kleron/pull/99',
      branch: 'fix/issue-42',
      remote: 'origin',
      draft: true
    })
  })

  it('creates a fork remote when pushing from a local checkout whose origin is upstream', async () => {
    const ws = path.resolve('/dev/kleron/.claude/worktrees/fix-issue-42')
    const { service, runGh, gitRaw } = createMockService({
      pathExists: (p) => p === ws,
      runGh: vi.fn(async (args) => {
        if (args[0] === 'auth') {
          return 'github.com\n  ✓ Logged in to github.com account contributor (keyring)'
        }
        if (args[0] === 'pr' && args[1] === 'create') {
          return 'https://github.com/thoughtreactordm/kleron/pull/100\n'
        }
        return ''
      }),
      gitRaw: vi.fn(async (_cwd, args) => {
        if (args[0] === 'rev-parse') return 'fix/issue-42\n'
        if (args[0] === 'merge-base') return 'abc1234\n'
        if (args[0] === 'status') return ''
        if (args[0] === 'rev-list') return '2\n'
        if (args[0] === 'remote' && args[1] === '-v') {
          return 'origin\thttps://github.com/thoughtreactordm/kleron.git (push)\n'
        }
        return ''
      })
    })

    const res = await service.pushAndCreateDraftPr({
      workspacePath: ws,
      branch: 'fix/issue-42',
      repo: 'thoughtreactordm/kleron',
      issueNumber: 42,
      title: 'fix: contributor fix',
      body: 'Summary',
      pushRemote: 'origin',
      approved: true
    })

    expect(runGh).toHaveBeenCalledWith(
      ['repo', 'fork', 'thoughtreactordm/kleron', '--clone=false', '--remote=false'],
      ws,
      undefined,
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
    expect(gitRaw).toHaveBeenCalledWith(ws, [
      'remote',
      'add',
      'kleron-fork',
      'https://github.com/contributor/kleron.git'
    ])
    expect(gitRaw).toHaveBeenCalledWith(ws, ['push', '-u', 'kleron-fork', 'fix/issue-42'])
    expect(res).toEqual({
      prUrl: 'https://github.com/thoughtreactordm/kleron/pull/100',
      branch: 'fix/issue-42',
      remote: 'kleron-fork',
      draft: true
    })
  })

  it('guards removeWorkspace against deleting paths outside diagnosis directories', async () => {
    const { service, rmRecursive } = createMockService()
    await expect(
      service.removeWorkspace({
        workspacePath: '/home/user/important-project',
        source: 'fork-clone'
      })
    ).rejects.toThrow(/Refusing to remove directory outside/i)
    expect(rmRecursive).not.toHaveBeenCalled()

    const validPath = path.join('/tmp/kleron-userdata', 'diagnosis-workspaces', 'issue-42')
    await service.removeWorkspace({ workspacePath: validPath, source: 'fork-clone' })
    expect(rmRecursive).toHaveBeenCalledWith(path.resolve(validPath))
  })

  it('keeps a diagnosis worktree while another worktree is inside it', async () => {
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-diagnosis-')))
    try {
      const workspacePath = path.join(repo, '.claude', 'worktrees', 'fix-issue-42')
      const innerName = path.join('.claude', 'worktrees', 'inner')
      const inner = path.join(workspacePath, innerName)
      fs.mkdirSync(inner, { recursive: true })
      const { service, gitRaw, rmRecursive } = createMockService({
        gitRaw: vi.fn(
          async () => `worktree ${repo}\n\nworktree ${workspacePath}\n\nworktree ${inner}\n`
        )
      })

      await expect(
        service.removeWorkspace({ workspacePath, source: 'local-worktree', localRepoPath: repo })
      ).rejects.toThrow(innerName)
      expect(gitRaw).not.toHaveBeenCalledWith(repo, expect.arrayContaining(['remove']))
      expect(rmRecursive).not.toHaveBeenCalled()
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
})
