// =============================================================================
// DiagnosisWorkspaceService — explicit opt-in Fork & Draft PR helper (WS56-10)
// =============================================================================
// Manages Stage 2 of Agent Diagnosis (`spec-0-29-0-qol-and-fixes` §6.2 / Q5):
// - Checks `gh auth status` with actionable error messaging.
// - Detects a usable local Kleron repo (`bugReport.localRepoPath` or current
//   space) vs. an explicit fork-clone into `<userData>/diagnosis-workspaces/issue-<N>`.
// - Creates an isolated `fix/issue-<N>` worktree or fork clone ONLY when called
//   with `confirmed: true`.
// - Summarizes the workspace diff for user review before any push/PR.
// - Pushes to the user's fork and opens a Draft PR (`gh pr create --draft`)
//   referencing `Fixes #<N>` with the Kleron disclosure footer ONLY when called
//   with `approved: true`.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { mkdir, readFile, rm } from 'fs/promises'
import { app } from 'electron'
import {
  DIAGNOSIS_WORKSPACES_DIRNAME,
  diagnosisBranchName,
  ensurePrDisclosureAndLink,
  normalizeBugReportRepo,
  type DiagnosisDiffFile,
  type DiagnosisDiffSummary,
  type DiagnosisDraftPrInput,
  type DiagnosisDraftPrResult,
  type DiagnosisEnvInspectInput,
  type DiagnosisGhAuthStatus,
  type DiagnosisRepoDetection,
  type DiagnosisWorkspaceHandle,
  type DiagnosisWorkspacePrepareInput,
  type DiagnosisWorkspaceRemoveInput
} from '../../../shared/bugReport'
import { worktreeDirFor } from '../../../shared/familiar/squad'
import { createGit } from '../../git/gitService'
import {
  createWorktree,
  isGitWorkTree,
  nestedWorktreesReason,
  type WorktreeInfo
} from '../../git/WorktreeService'
import { ghError, runGh, type RunGhFn } from '../../util/ghCli'
import { settingsService } from '../SettingsService'

const FORK_CLONE_TIMEOUT_MS = 180_000
const PR_CREATE_TIMEOUT_MS = 60_000
const MAX_DIFF_PREVIEW_CHARS = 24_000

export type GitRawFn = (cwd: string, args: string[]) => Promise<string>

export interface DiagnosisWorkspaceDeps {
  runGh: RunGhFn
  gitRaw: GitRawFn
  isGitWorkTree: (dir: string) => Promise<boolean>
  createWorktree: typeof createWorktree
  getUserDataPath: () => string
  getConfiguredRepo: () => string
  getConfiguredLocalRepoPath: () => string
  pathExists: (p: string) => boolean
  readTextFile: (p: string) => Promise<string>
  mkdirRecursive: (p: string) => Promise<void>
  rmRecursive: (p: string) => Promise<void>
}

function defaultDeps(): DiagnosisWorkspaceDeps {
  return {
    runGh,
    gitRaw: (cwd, args) => createGit(cwd).raw(args),
    isGitWorkTree,
    createWorktree,
    getUserDataPath: () => app.getPath('userData'),
    getConfiguredRepo: () => settingsService.get('bugReport.repo'),
    getConfiguredLocalRepoPath: () => settingsService.get('bugReport.localRepoPath'),
    pathExists: (p) => fs.existsSync(p),
    readTextFile: (p) => readFile(p, 'utf-8'),
    mkdirRecursive: async (p) => {
      await mkdir(p, { recursive: true })
    },
    rmRecursive: (p) => rm(p, { recursive: true, force: true })
  }
}

interface ParsedRemote {
  name: string
  url: string
  slug: string | null
}

/** Extract `owner/repo` from an HTTPS or SSH GitHub remote URL, or null. */
export function parseGitHubRemoteSlug(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim()
  const httpsMatch = trimmed.match(
    /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i
  )
  if (httpsMatch) return httpsMatch[1]
  const sshMatch = trimmed.match(/github\.com:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i)
  if (sshMatch) return sshMatch[1]
  return null
}

/** Parse `git remote -v` push/fetch entries into unique remote records. */
function parseGitRemotes(raw: string): ParsedRemote[] {
  const byName = new Map<string, ParsedRemote>()
  for (const line of raw.split(/\r?\n/)) {
    const match = line.trim().match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/)
    if (!match) continue
    const [, name, url, kind] = match
    // Prefer `(push)` entry if both exist.
    if (!byName.has(name) || kind === 'push') {
      byName.set(name, { name, url, slug: parseGitHubRemoteSlug(url) })
    }
  }
  return [...byName.values()]
}

function parseLoginFromAuthOutput(output: string): string | undefined {
  const match =
    output.match(/Logged in to [^\s]+ account ([A-Za-z0-9-]+)/i) ??
    output.match(/Logged in to [^\s]+ as ([A-Za-z0-9-]+)/i)
  return match?.[1]
}

function isInsideDir(targetPath: string, parentDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath)
  const resolvedParent = path.resolve(parentDir)
  const rel = path.relative(resolvedParent, resolvedTarget)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function validateIssueNumber(issueNumber: number): number {
  if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
    throw new Error('A valid positive GitHub issue number is required.')
  }
  return issueNumber
}

export class DiagnosisWorkspaceService {
  private readonly deps: DiagnosisWorkspaceDeps

  constructor(overrides: Partial<DiagnosisWorkspaceDeps> = {}) {
    this.deps = { ...defaultDeps(), ...overrides }
  }

  /** Base directory for opt-in fork clones: `<userData>/diagnosis-workspaces`. */
  getWorkspacesRoot(): string {
    return path.join(this.deps.getUserDataPath(), DIAGNOSIS_WORKSPACES_DIRNAME)
  }

  /** Planned clone path for an issue number (or placeholder when unknown). */
  plannedForkClonePath(issueNumber?: number): string {
    const segment =
      issueNumber && Number.isInteger(issueNumber) && issueNumber > 0
        ? `issue-${issueNumber}`
        : 'issue-<N>'
    return path.join(this.getWorkspacesRoot(), segment)
  }

  /** Planned worktree path inside a local Kleron checkout. */
  plannedLocalWorktreePath(localRepoPath: string, issueNumber?: number): string {
    const branch =
      issueNumber && Number.isInteger(issueNumber) && issueNumber > 0
        ? diagnosisBranchName(issueNumber)
        : 'fix/issue-N'
    return path.join(localRepoPath, '.claude', 'worktrees', worktreeDirFor(branch))
  }

  /** Check whether `gh` is installed and authenticated. Never throws. */
  async checkGhAuth(): Promise<DiagnosisGhAuthStatus> {
    try {
      const stdout = await this.deps.runGh(['auth', 'status'])
      let login = parseLoginFromAuthOutput(stdout)
      if (!login) {
        try {
          const apiLogin = (await this.deps.runGh(['api', 'user', '--jq', '.login'])).trim()
          if (apiLogin) login = apiLogin
        } catch {
          // Best-effort login lookup; auth status itself already succeeded.
        }
      }
      return { available: true, authenticated: true, ...(login ? { login } : {}) }
    } catch (err) {
      const cause = (err as { cause?: unknown })?.cause ?? err
      const errno = (cause as NodeJS.ErrnoException)?.code
      if (errno === 'ENOENT' || /not installed/i.test(err instanceof Error ? err.message : '')) {
        return {
          available: false,
          authenticated: false,
          error:
            'GitHub CLI (gh) is not installed. Install it from https://cli.github.com/ and run `gh auth login`.'
        }
      }
      const detail = ghError(cause)
      return {
        available: true,
        authenticated: false,
        error: `GitHub CLI (gh) is not authenticated (${detail}). Run \`gh auth login\` in your terminal, then retry.`
      }
    }
  }

  /**
   * Check whether `dirPath` is a valid local Kleron git checkout (matching
   * `upstreamRepo` remote or `package.json` name `"kleron"`).
   */
  async isKleronRepoDir(dirPath: string, upstreamRepo: string): Promise<boolean> {
    const trimmed = dirPath.trim()
    if (!trimmed || !this.deps.pathExists(trimmed)) return false
    if (!(await this.deps.isGitWorkTree(trimmed))) return false

    const targetSlug = normalizeBugReportRepo(upstreamRepo).toLowerCase()
    const targetName = targetSlug.split('/')[1] ?? 'kleron'

    try {
      const remotesRaw = await this.deps.gitRaw(trimmed, ['remote', '-v'])
      const remotes = parseGitRemotes(remotesRaw)
      if (
        remotes.some((r) => {
          const slug = r.slug?.toLowerCase()
          if (!slug) return false
          return slug === targetSlug || slug.endsWith(`/${targetName}`)
        })
      ) {
        return true
      }
    } catch {
      // Remote inspection failed; fall back to package.json check below.
    }

    try {
      const pkgPath = path.join(trimmed, 'package.json')
      if (!this.deps.pathExists(pkgPath)) return false
      const parsed = JSON.parse(await this.deps.readTextFile(pkgPath)) as { name?: unknown }
      return typeof parsed.name === 'string' && parsed.name.toLowerCase() === targetName
    } catch {
      // Missing or invalid package.json: not a recognized Kleron checkout.
      return false
    }
  }

  /**
   * Inspect the environment for Stage 1 (read-only diagnosis) and Stage 2
   * (opt-in confirmation modal): checks `bugReport.localRepoPath`, current space
   * paths, planned paths/branch, and `gh auth status`. Pure read-only.
   */
  async inspectEnvironment(input?: DiagnosisEnvInspectInput): Promise<DiagnosisRepoDetection> {
    const upstreamRepo = normalizeBugReportRepo(input?.repo || this.deps.getConfiguredRepo())
    const issueNumber = input?.issueNumber
    const plannedBranch =
      issueNumber && Number.isInteger(issueNumber) && issueNumber > 0
        ? diagnosisBranchName(issueNumber)
        : 'fix/issue-<N>'

    let localRepoPath: string | null = null
    let source: 'setting' | 'current-space' | 'none' = 'none'

    const configuredPath = (this.deps.getConfiguredLocalRepoPath() || '').trim()
    if (configuredPath && (await this.isKleronRepoDir(configuredPath, upstreamRepo))) {
      localRepoPath = path.resolve(configuredPath)
      source = 'setting'
    } else if (input?.workspacePaths?.length) {
      for (const candidate of input.workspacePaths) {
        if (await this.isKleronRepoDir(candidate, upstreamRepo)) {
          localRepoPath = path.resolve(candidate)
          source = 'current-space'
          break
        }
      }
    }

    const ghAuth = await this.checkGhAuth()

    return {
      localRepoPath,
      source,
      upstreamRepo,
      plannedLocalWorktreePath: localRepoPath
        ? this.plannedLocalWorktreePath(localRepoPath, issueNumber)
        : null,
      plannedForkClonePath: this.plannedForkClonePath(issueNumber),
      plannedBranch,
      ghAuth
    }
  }

  /**
   * Prepare an isolated diagnosis workspace (Stage 2).
   * Triggered ONLY when `input.confirmed === true`.
   */
  async prepareWorkspace(input: DiagnosisWorkspacePrepareInput): Promise<DiagnosisWorkspaceHandle> {
    if (!input.confirmed) {
      throw new Error(
        'Explicit user confirmation is required before creating a diagnosis workspace.'
      )
    }
    const issueNumber = validateIssueNumber(input.issueNumber)
    const upstreamRepo = normalizeBugReportRepo(input.repo || this.deps.getConfiguredRepo())

    const ghAuth = await this.checkGhAuth()
    if (!ghAuth.available || !ghAuth.authenticated) {
      throw new Error(ghAuth.error || 'GitHub CLI (gh) authentication is required.')
    }

    const env = await this.inspectEnvironment({
      repo: upstreamRepo,
      issueNumber,
      workspacePaths: input.workspacePaths
    })

    const requestedBranch = diagnosisBranchName(issueNumber)

    // Path A: reuse configured local Kleron repo (or current space) via clean worktree.
    if (env.localRepoPath && !input.preferForkClone) {
      const wt: WorktreeInfo = await this.deps.createWorktree({
        projectPath: env.localRepoPath,
        folderPath: env.localRepoPath,
        agentLabel: 'Bug Diagnosis',
        terminalId: `diagnosis:${issueNumber}`,
        branchName: requestedBranch
      })

      const pushRemote = await this.pickLocalPushRemote(wt.path, upstreamRepo, ghAuth.login)

      console.info('[bugReport:diagnosis] prepared local worktree', {
        issueNumber,
        branch: wt.branch,
        workspacePath: wt.path,
        localRepoPath: env.localRepoPath,
        pushRemote
      })

      return {
        issueNumber,
        repo: upstreamRepo,
        workspacePath: wt.path,
        branch: wt.branch,
        source: 'local-worktree',
        localRepoPath: env.localRepoPath,
        ...(ghAuth.login ? { forkOwner: ghAuth.login } : {}),
        pushRemote
      }
    }

    // Path B: fork & clone into `<userData>/diagnosis-workspaces/issue-<N>`.
    const rootDir = this.getWorkspacesRoot()
    const targetDir = this.plannedForkClonePath(issueNumber)
    await this.deps.mkdirRecursive(rootDir)

    if (this.deps.pathExists(targetDir)) {
      const isRepo = await this.deps.isGitWorkTree(targetDir)
      if (!isRepo) {
        throw new Error(
          `Target diagnosis path already exists and is not a git repository: ${targetDir}`
        )
      }
      await this.checkoutOrCreateBranch(targetDir, requestedBranch)
    } else {
      await this.deps.runGh(
        ['repo', 'fork', upstreamRepo, '--clone', '--', targetDir],
        rootDir,
        undefined,
        {
          timeoutMs: FORK_CLONE_TIMEOUT_MS
        }
      )
      await this.checkoutOrCreateBranch(targetDir, requestedBranch)
    }

    console.info('[bugReport:diagnosis] prepared fork clone workspace', {
      issueNumber,
      branch: requestedBranch,
      workspacePath: targetDir,
      upstreamRepo
    })

    return {
      issueNumber,
      repo: upstreamRepo,
      workspacePath: targetDir,
      branch: requestedBranch,
      source: 'fork-clone',
      ...(ghAuth.login ? { forkOwner: ghAuth.login } : {}),
      pushRemote: 'origin'
    }
  }

  /**
   * Compute a reviewable diff summary for the diagnosis workspace so the user
   * can inspect exact files and changes before approving push & Draft PR.
   */
  async getDiffSummary(workspacePath: string): Promise<DiagnosisDiffSummary> {
    const resolved = path.resolve(workspacePath)
    if (!this.deps.pathExists(resolved) || !(await this.deps.isGitWorkTree(resolved))) {
      throw new Error(`Diagnosis workspace is not a valid git repository: ${resolved}`)
    }

    const branch = (await this.deps.gitRaw(resolved, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    const baseRef = await this.resolveBaseRef(resolved)

    const statusOut = await this.deps.gitRaw(resolved, ['status', '--porcelain'])
    const statusLines = statusOut
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean)
    const uncommittedCount = statusLines.length

    let aheadCommits = 0
    try {
      const countRaw = (
        await this.deps.gitRaw(resolved, ['rev-list', '--count', `${baseRef}..HEAD`])
      ).trim()
      aheadCommits = Number.parseInt(countRaw, 10) || 0
    } catch {
      // Base ref equals HEAD or shallow history without merge-base: treat as 0 ahead.
      aheadCommits = 0
    }

    const [numstatRaw, nameStatusRaw, statRaw, diffRaw] = await Promise.all([
      this.deps.gitRaw(resolved, ['diff', '--numstat', baseRef]).catch(() => ''),
      this.deps.gitRaw(resolved, ['diff', '--name-status', baseRef]).catch(() => ''),
      this.deps.gitRaw(resolved, ['diff', '--stat', baseRef]).catch(() => ''),
      this.deps.gitRaw(resolved, ['diff', baseRef]).catch(() => '')
    ])

    const statusByFile = new Map<string, string>()
    for (const line of nameStatusRaw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const parts = trimmed.split('\t')
      if (parts.length >= 2) {
        const filePath = parts[parts.length - 1]
        statusByFile.set(filePath, parts[0])
      }
    }

    const files: DiagnosisDiffFile[] = []
    let totalAdditions = 0
    let totalDeletions = 0

    for (const line of numstatRaw.split(/\r?\n/)) {
      if (!line.trim()) continue
      const parts = line.split('\t')
      if (parts.length < 3) continue
      const add = parts[0] === '-' ? 0 : Number.parseInt(parts[0], 10) || 0
      const del = parts[1] === '-' ? 0 : Number.parseInt(parts[1], 10) || 0
      const filePath = parts.slice(2).join('\t')
      totalAdditions += add
      totalDeletions += del
      files.push({
        path: filePath,
        status: statusByFile.get(filePath) ?? 'M',
        additions: add,
        deletions: del
      })
    }

    // Include untracked files so the user never misses an uncommitted new file.
    const seen = new Set(files.map((f) => f.path))
    for (const line of statusLines) {
      if (!line.startsWith('?? ')) continue
      const untracked = line.slice(3).trim()
      if (untracked && !seen.has(untracked)) {
        seen.add(untracked)
        files.push({ path: untracked, status: '?', additions: 0, deletions: 0 })
      }
    }

    const truncated = diffRaw.length > MAX_DIFF_PREVIEW_CHARS
    const diffPreview = truncated
      ? `${diffRaw.slice(0, MAX_DIFF_PREVIEW_CHARS)}\n\n... [diff truncated at ${MAX_DIFF_PREVIEW_CHARS} characters]`
      : diffRaw

    return {
      workspacePath: resolved,
      branch,
      baseRef,
      clean: uncommittedCount === 0,
      uncommittedCount,
      aheadCommits,
      files,
      totalAdditions,
      totalDeletions,
      statText: statRaw.trim(),
      diffPreview,
      truncated
    }
  }

  /**
   * Push the diagnosis branch to the user's fork and open a Draft PR targeting
   * `input.repo` referencing `Fixes #<N>` with the Kleron disclosure footer.
   * Triggered ONLY when `input.approved === true`.
   */
  async pushAndCreateDraftPr(input: DiagnosisDraftPrInput): Promise<DiagnosisDraftPrResult> {
    if (!input.approved) {
      throw new Error('Explicit user approval is required before pushing and opening a Draft PR.')
    }
    const issueNumber = validateIssueNumber(input.issueNumber)
    const title = input.title.trim()
    if (!title) {
      throw new Error('A pull request title is required.')
    }

    const resolvedPath = path.resolve(input.workspacePath)
    if (!this.deps.pathExists(resolvedPath) || !(await this.deps.isGitWorkTree(resolvedPath))) {
      throw new Error(`Diagnosis workspace is not a valid git repository: ${resolvedPath}`)
    }

    const ghAuth = await this.checkGhAuth()
    if (!ghAuth.available || !ghAuth.authenticated) {
      throw new Error(ghAuth.error || 'GitHub CLI (gh) authentication is required.')
    }

    const diff = await this.getDiffSummary(resolvedPath)
    if (!diff.clean) {
      throw new Error(
        `Workspace has ${diff.uncommittedCount} uncommitted change(s). Ask the agent to commit or discard them before pushing.`
      )
    }
    if (diff.aheadCommits <= 0) {
      throw new Error(
        'No committed changes found on this branch yet. Ask the agent to commit the verified fix before opening a Draft PR.'
      )
    }

    const upstreamRepo = normalizeBugReportRepo(input.repo)
    const [upstreamOwner, upstreamName] = upstreamRepo.split('/')
    const branch = input.branch.trim() || diff.branch

    const { remoteName, headSpec } = await this.resolveForkPushTarget(
      resolvedPath,
      upstreamRepo,
      upstreamOwner,
      upstreamName,
      branch,
      ghAuth.login,
      input.pushRemote
    )

    await this.deps.gitRaw(resolvedPath, ['push', '-u', remoteName, branch])

    const finalBody = ensurePrDisclosureAndLink(input.body, issueNumber)
    const prStdout = await this.deps.runGh(
      [
        'pr',
        'create',
        '--draft',
        '--repo',
        upstreamRepo,
        '--head',
        headSpec,
        '--title',
        title,
        '--body-file',
        '-'
      ],
      resolvedPath,
      finalBody,
      { timeoutMs: PR_CREATE_TIMEOUT_MS }
    )

    const urlMatch = prStdout.match(/https:\/\/github\.com\/[^\s]+\/pull\/\d+/i)
    const prUrl = urlMatch?.[0] ?? prStdout.trim().split(/\r?\n/).pop()?.trim() ?? ''
    if (!prUrl) {
      throw new Error('Draft PR was created, but gh did not return a pull request URL.')
    }

    console.info('[bugReport:diagnosis] opened draft PR', {
      issueNumber,
      branch,
      remote: remoteName,
      prUrl
    })

    return {
      prUrl,
      branch,
      remote: remoteName,
      draft: true
    }
  }

  /**
   * Remove a previously created diagnosis workspace, guarded by strict path
   * containment so arbitrary directories can never be deleted.
   */
  async removeWorkspace(input: DiagnosisWorkspaceRemoveInput): Promise<void> {
    const resolvedTarget = path.resolve(input.workspacePath)
    if (input.source === 'fork-clone') {
      const root = this.getWorkspacesRoot()
      if (!isInsideDir(resolvedTarget, root)) {
        throw new Error(`Refusing to remove directory outside ${root}`)
      }
      await this.deps.rmRecursive(resolvedTarget)
      return
    }

    const repo = input.localRepoPath
    if (!repo) {
      throw new Error('localRepoPath is required to remove a diagnosis worktree.')
    }
    const worktreesRoot = path.join(path.resolve(repo), '.claude', 'worktrees')
    if (!isInsideDir(resolvedTarget, worktreesRoot)) {
      throw new Error(`Refusing to remove worktree outside ${worktreesRoot}`)
    }
    const nested = await nestedWorktreesReason(
      (args) => this.deps.gitRaw(repo, args),
      resolvedTarget
    )
    if (nested) throw new Error(nested)
    try {
      await this.deps.gitRaw(repo, ['worktree', 'remove', '--force', resolvedTarget])
    } catch {
      // Worktree already unregistered in git metadata; clean up remaining directory.
      await this.deps.rmRecursive(resolvedTarget)
    }
  }

  private async checkoutOrCreateBranch(repoDir: string, branch: string): Promise<void> {
    const existing = (
      await this.deps
        .gitRaw(repoDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
        .catch(() => '')
    ).trim()
    if (existing) {
      await this.deps.gitRaw(repoDir, ['checkout', branch])
    } else {
      await this.deps.gitRaw(repoDir, ['checkout', '-b', branch])
    }
  }

  private async pickLocalPushRemote(
    repoDir: string,
    upstreamRepo: string,
    login?: string
  ): Promise<string> {
    try {
      const remotes = parseGitRemotes(await this.deps.gitRaw(repoDir, ['remote', '-v']))
      const [upstreamOwner, upstreamName] = upstreamRepo.toLowerCase().split('/')
      if (login) {
        const lowerLogin = login.toLowerCase()
        const userRemote = remotes.find((r) => {
          const slug = r.slug?.toLowerCase()
          return slug === `${lowerLogin}/${upstreamName}`
        })
        if (userRemote) return userRemote.name
        if (lowerLogin === upstreamOwner) {
          const origin = remotes.find((r) => r.name === 'origin')
          if (origin) return origin.name
        }
      }
      const origin = remotes.find((r) => r.name === 'origin')
      return origin?.name ?? remotes[0]?.name ?? 'origin'
    } catch {
      // Default to origin if remotes cannot be inspected.
      return 'origin'
    }
  }

  private async resolveBaseRef(repoDir: string): Promise<string> {
    const candidates = [
      'upstream/main',
      'origin/main',
      'upstream/master',
      'origin/master',
      'main',
      'master'
    ]
    for (const ref of candidates) {
      try {
        const mergeBase = (await this.deps.gitRaw(repoDir, ['merge-base', 'HEAD', ref])).trim()
        if (mergeBase) return mergeBase
      } catch {
        // Candidate ref doesn't exist in this repo; try the next one.
      }
    }
    return 'HEAD'
  }

  private async resolveForkPushTarget(
    repoDir: string,
    upstreamRepo: string,
    upstreamOwner: string,
    upstreamName: string,
    branch: string,
    login: string | undefined,
    preferredRemote: string | undefined
  ): Promise<{ remoteName: string; headSpec: string }> {
    const remotes = parseGitRemotes(
      await this.deps.gitRaw(repoDir, ['remote', '-v']).catch(() => '')
    )
    const lowerUpstream = upstreamRepo.toLowerCase()
    const lowerLogin = login?.toLowerCase()

    // Case 1: User is the upstream owner — pushing to preferred/origin is fine.
    if (lowerLogin && lowerLogin === upstreamOwner.toLowerCase()) {
      const remote = preferredRemote || remotes.find((r) => r.name === 'origin')?.name || 'origin'
      return { remoteName: remote, headSpec: branch }
    }

    // Case 2: Preferred remote (or any existing remote) already points to the user's fork.
    if (lowerLogin) {
      const expectedForkSlug = `${lowerLogin}/${upstreamName.toLowerCase()}`
      const preferred = preferredRemote
        ? remotes.find((r) => r.name === preferredRemote)
        : undefined
      if (preferred?.slug?.toLowerCase() === expectedForkSlug) {
        return { remoteName: preferred.name, headSpec: `${login}:${branch}` }
      }
      const forkRemote = remotes.find(
        (r) =>
          r.slug?.toLowerCase() === expectedForkSlug ||
          r.slug?.toLowerCase().startsWith(`${lowerLogin}/`)
      )
      if (forkRemote) {
        return { remoteName: forkRemote.name, headSpec: `${login}:${branch}` }
      }

      // Case 3: Local checkout only has upstream remote — create/ensure fork and add `kleron-fork` remote.
      await this.deps.runGh(
        ['repo', 'fork', upstreamRepo, '--clone=false', '--remote=false'],
        repoDir,
        undefined,
        { timeoutMs: PR_CREATE_TIMEOUT_MS }
      )
      const forkUrl = `https://github.com/${login}/${upstreamName}.git`
      const existingForkRemote = remotes.find((r) => r.name === 'kleron-fork')
      if (existingForkRemote) {
        await this.deps.gitRaw(repoDir, ['remote', 'set-url', 'kleron-fork', forkUrl])
      } else {
        await this.deps.gitRaw(repoDir, ['remote', 'add', 'kleron-fork', forkUrl])
      }
      return { remoteName: 'kleron-fork', headSpec: `${login}:${branch}` }
    }

    // Fallback when login couldn't be determined (e.g. offline/custom gh host):
    // trust preferred remote if it doesn't point directly at upstream.
    const candidate = remotes.find((r) => r.name === (preferredRemote || 'origin'))
    if (candidate && candidate.slug?.toLowerCase() !== lowerUpstream) {
      const owner = candidate.slug?.split('/')[0]
      return {
        remoteName: candidate.name,
        headSpec: owner ? `${owner}:${branch}` : branch
      }
    }
    return { remoteName: preferredRemote || 'origin', headSpec: branch }
  }
}

export const diagnosisWorkspaceService = new DiagnosisWorkspaceService()
