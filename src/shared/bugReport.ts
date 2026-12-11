// =============================================================================
// bugReport — shared data shapes & pure formatters for Error Reporting (WS56-9).
// =============================================================================
// Pure TypeScript: no Vue, no Electron, no Node APIs. Consumed by main
// (`bugReportBundle.ts`), preload (`system.ts`), and renderer (`BugReportModal`,
// `useBugReportStore`, `notifyError`).
// =============================================================================

export const DEFAULT_BUG_REPORT_REPO = 'thoughtreactordm/kleron'
export const DEFAULT_BUG_REPORT_TAIL_LINES = 150
/**
 * Safe GitHub issue URL query length ceiling (browsers & GitHub's nginx
 * reliably accept ~8 KB URLs; leave headroom for encoding overhead).
 */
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
  /** Last N lines of diagnostics, scrubbed of paths and secrets. */
  diagnosticsTail: string
  /** Total number of paths, tokens, emails, and local IPs redacted. */
  redactionCount: number
}

export interface FormatBugReportOptions {
  bundle: BugReportBundle
  userNote?: string
  /** Optional user-edited diagnostics tail (defaults to `bundle.diagnosticsTail`). */
  diagnosticsTail?: string
}

/** Validate and normalize an `owner/repo` slug, falling back to the upstream Kleron repo. */
export function normalizeBugReportRepo(raw: string | undefined | null): string {
  const trimmed = (raw ?? '')
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed) ? trimmed : DEFAULT_BUG_REPORT_REPO
}

/** Build a clean Markdown bug report from a scrubbed bundle and optional user note. */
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
  /** True when the diagnostics tail had to be truncated to fit URL length limits. */
  truncated: boolean
}

/**
 * Build a pre-filled `https://github.com/<owner>/<repo>/issues/new?...` URL.
 * Truncates the diagnostics section when needed so the browser / GitHub never
 * rejects the URL with HTTP 414.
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

  // Binary-search the longest diagnostics tail slice that fits inside maxUrlChars.
  const rawTail = (opts.diagnosticsTail ?? opts.bundle.diagnosticsTail).trim()
  const notice =
    '\n... [diagnostics truncated for URL length — full scrubbed report copied to clipboard; paste here]'

  const withoutTailBody = formatBugReportMarkdown({
    ...opts,
    diagnosticsTail:
      '_Diagnostics truncated for URL length — paste full scrubbed report from clipboard._'
  })
  if (encode(withoutTailBody).length > maxUrlChars) {
    // Even without diagnostics, cap the body itself.
    const clipped = withoutTailBody.slice(0, Math.max(200, Math.floor(maxUrlChars / 3)))
    return {
      url: encode(`${clipped}\n\n_(Truncated — full report copied to clipboard)_`),
      truncated: true
    }
  }

  // Keep the *newest* tail lines (end of the log) up to the budget.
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

/** Suggest a concise default issue title from the error context or user note. */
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

/**
 * Build the structured prompt sent to the dedicated Bug Report agent chat.
 * Instructs the agent to summarize, inspect for obvious causes, propose the
 * GitHub issue title/body/labels, and wait for explicit user approval before
 * running `gh issue create`.
 */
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
