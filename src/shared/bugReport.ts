// Shared shapes and pure formatters for error reporting and agent diagnosis. No Vue, Electron or
// Node APIs.
export const DEFAULT_BUG_REPORT_REPO = 'thoughtreactordm/kleron'
export const DEFAULT_BUG_REPORT_TAIL_LINES = 150

export const DIAGNOSIS_WORKSPACES_DIRNAME = 'diagnosis-workspaces'

export const DIAGNOSIS_PR_DISCLOSURE_FOOTER = 'Diagnosed and drafted via Kleron'

export const MAX_GITHUB_ISSUE_URL_CHARS = 6500

export interface BugReportErrorContext {
  title: string
  description?: string
  stack?: string
}

export interface BugReportCaptureInput {
  activePanel?: string
  workspacePaths?: string[]
  error?: BugReportErrorContext
  tailLines?: number
}

export interface BugReportBundle {
  id: string
  capturedAt: string
  appVersion: string
  electronVersion: string
  platform: NodeJS.Platform
  arch: string
  experienceMode: string
  activePanel?: string
  error?: BugReportErrorContext

  diagnosticsTail: string

  redactionCount: number
  diagnosticsMeta?: {
    ringDropped: number
    sinkDropped: number
    logWritable: boolean
    logBytes: number
    osRelease: string
    byLevel: Record<string, number>
    topTags: Array<{ tag: string; count: number }>
    diagnosticsConfig?: { mode: string; enabled: boolean; consoleTee: boolean }
  }
}

export interface FormatBugReportOptions {
  bundle: BugReportBundle
  userNote?: string

  diagnosticsTail?: string
}

export function normalizeBugReportRepo(raw: string | undefined | null): string {
  const trimmed = (raw ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed) ? trimmed : DEFAULT_BUG_REPORT_REPO
}

export function formatBugReportMarkdown(opts: FormatBugReportOptions): string {
  const { bundle } = opts
  const note = opts.userNote?.trim()
  const tail = (opts.diagnosticsTail ?? bundle.diagnosticsTail).trim()

  const lines: string[] = []

  lines.push('## What happened')
  lines.push(note || '_No additional notes provided._')
  lines.push('')

  if (bundle.error) {
    lines.push('## Error')
    lines.push(`**${bundle.error.title}**`)
    if (bundle.error.description) {
      lines.push('')
      lines.push(bundle.error.description)
    }
    if (bundle.error.stack) {
      lines.push('')
      lines.push('```text')
      lines.push(bundle.error.stack.trim())
      lines.push('```')
    }
    lines.push('')
  }

  lines.push('## Environment')
  lines.push(`- **Kleron:** v${bundle.appVersion}`)
  lines.push(`- **Electron:** ${bundle.electronVersion}`)
  lines.push(`- **Platform:** ${bundle.platform} (${bundle.arch})`)
  lines.push(`- **Experience mode:** ${bundle.experienceMode}`)
  if (bundle.activePanel) {
    lines.push(`- **Active panel:** ${bundle.activePanel}`)
  }
  lines.push(`- **Captured at:** ${bundle.capturedAt}`)
  lines.push(`- **Bundle ID:** \`${bundle.id}\``)
  if (bundle.diagnosticsMeta) {
    const m = bundle.diagnosticsMeta
    lines.push(
      `- **Diagnostics ring:** dropped ${m.ringDropped}, sink-dropped ${m.sinkDropped}, writable ${m.logWritable}, bytes ${m.logBytes}, OS release ${m.osRelease}`
    )
    if (m.diagnosticsConfig) {
      lines.push(
        `- **Diagnostics config:** mode ${m.diagnosticsConfig.mode}, enabled ${m.diagnosticsConfig.enabled}, consoleTee ${m.diagnosticsConfig.consoleTee}`
      )
    }
    const levels = Object.entries(m.byLevel)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')
    if (levels) lines.push(`- **Diagnostics by level (ring):** ${levels}`)
    const tags = m.topTags.map((t) => `${t.tag}=${t.count}`).join(', ')
    if (tags) lines.push(`- **Top diagnostics tags (ring):** ${tags}`)
  }
  lines.push('')

  lines.push('## Scrubbed Diagnostics')
  if (tail) {
    lines.push('<details>')
    lines.push(
      `<summary>Recent diagnostics log (${bundle.redactionCount} redaction${bundle.redactionCount === 1 ? '' : 's'} applied)</summary>`
    )
    lines.push('')
    lines.push('```jsonl')
    lines.push(tail)
    lines.push('```')
    lines.push('</details>')
  } else {
    lines.push('_No diagnostics entries captured._')
  }

  return lines.join('\n')
}

export interface GitHubIssueUrlResult {
  url: string

  truncated: boolean
}

/**
 * Build a pre-filled `https://github.com/<owner>/<repo>/issues/new?...` URL. Truncates the
 * diagnostics section when needed so the browser / GitHub never rejects the URL with HTTP 414.
 */
export function buildGitHubIssueUrl(
  repo: string,
  opts: FormatBugReportOptions,
  maxUrlChars: number = MAX_GITHUB_ISSUE_URL_CHARS
): GitHubIssueUrlResult {
  const slug = normalizeBugReportRepo(repo)
  const baseUrl = `https://github.com/${slug}/issues/new`
  const title = defaultBugReportTitle(opts.bundle, opts.userNote)
  const fullBody = formatBugReportMarkdown(opts)

  const encode = (body: string): string => {
    const params = new URLSearchParams({ title, body, labels: 'bug' })
    return `${baseUrl}?${params.toString()}`
  }

  const fullUrl = encode(fullBody)
  if (fullUrl.length <= maxUrlChars) {
    return { url: fullUrl, truncated: false }
  }

  const rawTail = (opts.diagnosticsTail ?? opts.bundle.diagnosticsTail).trim()
  const notice =
    '\n... [diagnostics truncated for URL length — full scrubbed report copied to clipboard; paste here]'

  const withoutTailBody = formatBugReportMarkdown({
    ...opts,
    diagnosticsTail:
      '_Diagnostics truncated for URL length — paste full scrubbed report from clipboard._'
  })
  if (encode(withoutTailBody).length > maxUrlChars) {
    const clipped = withoutTailBody.slice(0, Math.max(200, Math.floor(maxUrlChars / 3)))
    return {
      url: encode(`${clipped}\n\n_(Truncated — full report copied to clipboard)_`),
      truncated: true
    }
  }

  let low = 0
  let high = rawTail.length
  let bestTail = ''
  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const candidateTail = mid === 0 ? '' : `...${rawTail.slice(rawTail.length - mid)}${notice}`
    const candidateUrl = encode(
      formatBugReportMarkdown({
        ...opts,
        diagnosticsTail:
          candidateTail ||
          '_Diagnostics truncated for URL length — paste full scrubbed report from clipboard._'
      })
    )
    if (candidateUrl.length <= maxUrlChars) {
      bestTail = candidateTail
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  const finalBody = formatBugReportMarkdown({
    ...opts,
    diagnosticsTail:
      bestTail ||
      '_Diagnostics truncated for URL length — paste full scrubbed report from clipboard._'
  })
  return { url: encode(finalBody), truncated: true }
}

export function defaultBugReportTitle(bundle: BugReportBundle, userNote?: string): string {
  const errTitle = bundle.error?.title?.trim()
  if (errTitle) {
    const cleaned = errTitle.replace(/\s+/g, ' ').slice(0, 80)
    return `Bug: ${cleaned}`
  }
  const firstLine = userNote?.trim().split(/\r?\n/)[0]?.replace(/\s+/g, ' ').slice(0, 80)
  if (firstLine) return `Bug: ${firstLine}`
  return `Bug report (v${bundle.appVersion})`
}

export function buildBugReportAgentPrompt(repo: string, opts: FormatBugReportOptions): string {
  const slug = normalizeBugReportRepo(repo)
  const reportMarkdown = formatBugReportMarkdown(opts)
  const fallback = buildGitHubIssueUrl(slug, opts)

  return [
    'You are helping the user draft and file a GitHub bug report for Kleron.',
    '',
    '## Instructions',
    '1. Summarize what went wrong based on the user note and the scrubbed diagnostics bundle below.',
    '2. Check the error message, stack trace, and log lines for any obvious root cause or reproduction clues (without modifying any files).',
    `3. Propose a clear GitHub issue for \`${slug}\` showing:`,
    '   - **Title**',
    '   - **Labels** (e.g. `bug` plus relevant area label if clear)',
    '   - **Body** (clean Markdown with Summary, Environment, Error/Steps, and relevant scrubbed log excerpts — never include raw secrets or local paths)',
    "4. **Wait for the user's explicit approval** before filing the issue.",
    `5. Once the user approves, file it with \`gh issue create --repo ${slug} --title ... --body ...\` and share the resulting issue URL. If \`gh\` is unavailable or not authenticated, give the user the copy-ready Markdown body and mention they can also open it in the browser via:`,
    `   ${fallback.url}`,
    '',
    '## Attached Bug Report Bundle (Scrubbed)',
    reportMarkdown
  ].join('\n')
}

export type DiagnosisWorkspaceSource = 'local-worktree' | 'fork-clone'

export interface DiagnosisGhAuthStatus {
  available: boolean
  authenticated: boolean
  login?: string
  error?: string
}

export interface DiagnosisEnvInspectInput {
  repo?: string
  issueNumber?: number
  workspacePaths?: string[]
}

export interface DiagnosisRepoDetection {
  localRepoPath: string | null

  source: 'setting' | 'current-space' | 'none'

  upstreamRepo: string

  plannedLocalWorktreePath: string | null

  plannedForkClonePath: string

  plannedBranch: string

  ghAuth: DiagnosisGhAuthStatus
}

export interface DiagnosisWorkspacePrepareInput {
  issueNumber: number
  repo?: string
  workspacePaths?: string[]

  confirmed: boolean

  preferForkClone?: boolean
}

export interface DiagnosisWorkspaceHandle {
  issueNumber: number
  repo: string
  workspacePath: string
  branch: string
  source: DiagnosisWorkspaceSource

  localRepoPath?: string

  forkOwner?: string

  pushRemote: string
}

export interface DiagnosisDiffFile {
  path: string
  status: string
  additions: number
  deletions: number
}

export interface DiagnosisDiffSummary {
  workspacePath: string
  branch: string
  baseRef: string
  clean: boolean
  uncommittedCount: number
  aheadCommits: number
  files: DiagnosisDiffFile[]
  totalAdditions: number
  totalDeletions: number
  statText: string

  diffPreview: string
  truncated: boolean
}

export interface DiagnosisDraftPrInput {
  workspacePath: string
  branch: string
  repo: string
  issueNumber: number
  title: string
  body: string
  pushRemote?: string

  approved: boolean
}

export interface DiagnosisDraftPrResult {
  prUrl: string
  branch: string
  remote: string
  draft: true
}

export interface DiagnosisWorkspaceRemoveInput {
  workspacePath: string
  source: DiagnosisWorkspaceSource
  localRepoPath?: string
}

export function diagnosisBranchName(issueNumber: number): string {
  const n = Math.floor(issueNumber)
  if (!Number.isFinite(n) || n <= 0) return 'fix/issue-unknown'
  return `fix/issue-${n}`
}

export function extractIssueNumberFromText(text: string, repo?: string): number | null {
  const slug = repo ? normalizeBugReportRepo(repo) : null

  if (slug) {
    const escaped = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const scopedUrlRe = new RegExp(`https://github\\.com/${escaped}/issues/(\\d+)`, 'gi')
    let match: RegExpExecArray | null = null
    let last: number | null = null
    while ((match = scopedUrlRe.exec(text)) !== null) {
      const n = Number(match[1])
      if (Number.isInteger(n) && n > 0) last = n
    }
    if (last !== null) return last
  }

  const anyUrlRe = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/(\d+)/gi
  let urlMatch: RegExpExecArray | null = null
  let lastUrl: number | null = null
  while ((urlMatch = anyUrlRe.exec(text)) !== null) {
    const n = Number(urlMatch[1])
    if (Number.isInteger(n) && n > 0) lastUrl = n
  }
  if (lastUrl !== null) return lastUrl

  const explicitRefRe = /\b(?:issue|filed|created|fixes|closes)\s+#(\d+)\b/gi
  let refMatch: RegExpExecArray | null = null
  let lastRef: number | null = null
  while ((refMatch = explicitRefRe.exec(text)) !== null) {
    const n = Number(refMatch[1])
    if (Number.isInteger(n) && n > 0) lastRef = n
  }
  return lastRef
}

export function ensurePrDisclosureAndLink(body: string, issueNumber: number): string {
  const trimmed = body.trim()
  const parts: string[] = trimmed ? [trimmed] : []

  const fixesRe = new RegExp(`\\b(?:fixes|closes|resolves)\\s+#${issueNumber}\\b`, 'i')
  if (!fixesRe.test(trimmed)) {
    parts.push(`Fixes #${issueNumber}`)
  }

  if (!trimmed.toLowerCase().includes(DIAGNOSIS_PR_DISCLOSURE_FOOTER.toLowerCase())) {
    parts.push(`---\n_${DIAGNOSIS_PR_DISCLOSURE_FOOTER}_`)
  }

  return parts.join('\n\n')
}

export interface ReadOnlyDiagnosisPromptOptions {
  repo: string
  issueNumber?: number | null
  localRepoPath?: string | null
  localRepoSource?: 'setting' | 'current-space' | 'none'
}

export function buildReadOnlyDiagnosisPrompt(opts: ReadOnlyDiagnosisPromptOptions): string {
  const slug = normalizeBugReportRepo(opts.repo)
  const issueRef =
    opts.issueNumber && opts.issueNumber > 0 ? `#${opts.issueNumber}` : 'the filed GitHub issue'

  const sourceInstructions = opts.localRepoPath
    ? [
        `A local Kleron checkout is available at \`${opts.localRepoPath}\` (${opts.localRepoSource === 'current-space' ? 'current space' : 'configured via bugReport.localRepoPath'}).`,
        `- Inspect files inside \`${opts.localRepoPath}\` **strictly read-only** (read files, grep/search, read-only \`git log\`/\`git blame\`) to trace the error stack, diagnostics tags, and code paths.`
      ]
    : [
        'No local Kleron repository checkout is configured.',
        `- Use read-only \`gh api\` / \`gh issue view\` against \`${slug}\` alongside the attached stack trace and scrubbed diagnostics logs to pinpoint the likely root cause.`
      ]

  return [
    'Perform a **read-only root-cause diagnosis** for this Kleron bug report.',
    '',
    '## Strict Constraints',
    '- **Read-only only**: do NOT edit files, do NOT create branches or commits, do NOT fork or open pull requests.',
    '- Never leak raw local paths, credentials, tokens, or unredacted user data in any drafted GitHub comment.',
    '',
    '## Inspection Scope',
    ...sourceInstructions,
    '',
    '## Deliverable',
    '1. Summarize the **probable root cause** with specific file paths, symbol names, or log evidence.',
    '2. Note **confidence level** (high / medium / low) and any missing reproduction details.',
    '3. Draft a concise technical diagnosis comment suitable for GitHub.',
    `4. If ${issueRef} has already been filed on \`${slug}\`, **wait for user confirmation** (or ask if they have not confirmed yet) before appending the comment with \`gh issue comment ${opts.issueNumber && opts.issueNumber > 0 ? opts.issueNumber : '<N>'} --repo ${slug} --body ...\`. If \`gh\` is unavailable or not authenticated, provide the copy-ready Markdown comment.`,
    '5. Remind the user that if they want Kleron to attempt a fix in an isolated workspace and draft a PR, they can opt in via the **Fork & Attempt Fix** button above.'
  ].join('\n')
}

export interface DiagnosisFixPromptOptions {
  repo: string
  issueNumber: number
  workspacePath: string
  branch: string
  source: DiagnosisWorkspaceSource
  diagnosticsContext?: string
  diagnosisSummary?: string
}

export function buildDiagnosisFixPrompt(opts: DiagnosisFixPromptOptions): string {
  const slug = normalizeBugReportRepo(opts.repo)
  const lines = [
    `You are working in an **isolated diagnosis workspace** to fix GitHub issue #${opts.issueNumber} for \`${slug}\`.`,
    '',
    '## Workspace',
    `- **Path:** \`${opts.workspacePath}\``,
    `- **Branch:** \`${opts.branch}\` (${opts.source === 'local-worktree' ? 'local git worktree' : 'isolated fork clone'})`,
    `- **Upstream repo:** \`${slug}\``,
    '',
    '## Workflow & Safety Rules',
    `1. Inspect issue #${opts.issueNumber} (e.g. \`gh issue view ${opts.issueNumber} --repo ${slug}\`) and the context below to confirm the root cause.`,
    '2. Implement a minimal, clean fix scoped strictly to this issue, and add or update targeted unit tests covering the regression.',
    '3. Verify your fix by running:',
    '   - `npm run lint && npm run typecheck`',
    '   - Targeted unit tests for the files you touched (`npx vitest run <test-file>`).',
    '4. Commit your verified changes cleanly to `' +
      opts.branch +
      '` using a Conventional Commit message.',
    '5. **STOP before pushing or opening a PR.** Do NOT run `git push` or `gh pr create` yourself — present a concise summary of the root cause, changed files, and check results so the user can review the diff and explicitly approve **Review Diff & Draft PR** from Kleron.'
  ]

  if (opts.diagnosisSummary?.trim()) {
    lines.push('', '## Prior Diagnosis Summary', opts.diagnosisSummary.trim().slice(0, 6000))
  }

  if (opts.diagnosticsContext?.trim()) {
    lines.push('', '## Scrubbed Bug Report Context', opts.diagnosticsContext.trim().slice(0, 8000))
  }

  return lines.join('\n')
}
