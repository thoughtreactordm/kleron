// Formatting, pinning and table styling shared by the Insights tabs (Console,
// Network, Storage, StackTrace).

import type { ContextCard } from '@shared/contextCards'
import type { A11yFinding, InsightEvent } from '@shared/preview/insights'

/**
 * One look for the Network and Storage tables. Headers are quiet micro labels,
 * not section labels, so they don't outweigh the rows. Rows are one line, so a
 * virtualized table can pin them to `INSIGHTS_ROW_HEIGHT`.
 */
export const INSIGHTS_TABLE_UI = {
  base: 'w-full table-fixed',
  th: 'type-micro px-3 py-1 text-muted',
  td: 'px-3 py-1.5 text-xs'
}

/** A table row: `py-1.5` around a 16px line, plus the 1px row divider. */
export const INSIGHTS_ROW_HEIGHT = 29

/** The last `segments` path segments of a URL, e.g. `src/main.ts`. */
export function shortPath(url: string, segments = 2): string {
  let path = url
  try {
    path = new URL(url).pathname
  } catch {
    // Not a full URL; trim the raw string instead.
  }
  return path.split('/').filter(Boolean).slice(-segments).join('/') || url
}

/** `512B`, `1.5KB`, `2.0MB`; empty when the size is unknown. */
export function formatBytes(bytes?: number): string {
  if (bytes === undefined) return ''
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

/** Compact age for a feed row: `now`, `12s`, `4m`, `2h`. */
export function relativeTime(ts: number, now = Date.now()): string {
  const sec = Math.floor((now - ts) / 1000)
  if (sec < 5) return 'now'
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  return `${Math.floor(min / 60)}h`
}

export type StatusColor = 'success' | 'warning' | 'error' | 'info' | 'neutral'

export function httpStatusColor(status: number): StatusColor {
  if (status >= 500) return 'error'
  if (status >= 400) return 'warning'
  if (status >= 300) return 'info'
  if (status >= 200) return 'success'
  return 'neutral'
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1) + '…'
}

/** The context card a pinned insight becomes in chat. */
export function insightToContextCard(event: InsightEvent): ContextCard {
  const d = event.detail
  let title = event.summary
  let preview = event.summary

  if (d.category === 'console') {
    title = `console.${d.level}: ${clip(d.args.join(' '), 60)}`
    preview = `[${d.level}] ${d.args.join(' ')}`
    if (d.stackTrace?.callFrames.length) {
      preview +=
        '\n' +
        d.stackTrace.callFrames
          .map((f) => `  at ${f.functionName || '(anonymous)'} (${f.url}:${f.lineNumber})`)
          .join('\n')
    }
  } else if (d.category === 'error') {
    title = `${d.errorType ?? 'Error'}: ${clip(d.message, 60)}`
    preview = `${d.errorType ?? 'Error'}: ${d.message}`
    if (d.sourceUrl) preview += `\n  at ${d.sourceUrl}:${d.lineNumber ?? '?'}`
  } else if (d.category === 'network') {
    let path = d.url
    try {
      path = new URL(d.url).pathname
    } catch {
      // Keep the raw URL.
    }
    title = `${d.method} ${d.failed ? 'failed' : (d.status ?? '…')} ${path}`
    preview = [
      `${d.method} ${d.url}`,
      d.failed ? `Failed: ${d.failureText ?? 'unknown error'}` : '',
      d.failed && d.status === undefined ? '' : `Status: ${d.status ?? '…'}`,
      d.durationMs !== undefined ? `Duration: ${d.durationMs}ms` : '',
      d.sizeBytes !== undefined ? `Size: ${d.sizeBytes}B` : ''
    ]
      .filter(Boolean)
      .join('\n')
  } else if (d.category === 'a11y') {
    title = `[${d.impact}] ${d.ruleId}: ${clip(d.help, 60)}`
    preview = [
      `Rule: ${d.ruleId} (${d.impact})`,
      d.help,
      `Selector: ${d.targetSelector}`,
      d.helpUrl ? `Help: ${d.helpUrl}` : ''
    ]
      .filter(Boolean)
      .join('\n')
  }

  return {
    id: `insight-${event.id}`,
    type: 'insight',
    title,
    summary: event.summary,
    content: d,
    preview,
    source: { panelId: 'insights', metadata: { eventId: event.id, category: event.category } },
    pinned: true,
    createdAt: Date.now()
  }
}

function formatA11yLocation(finding: A11yFinding): string | null {
  if (!finding.sourceBinding) return null
  const col = finding.sourceBinding.column ? `:${finding.sourceBinding.column}` : ''
  return `${finding.sourceBinding.file}:${finding.sourceBinding.line}${col}`
}

function formatA11yFindingMarkdown(finding: A11yFinding, pageUrl?: string | null): string {
  const location = formatA11yLocation(finding)
  return [
    `**[${finding.impact.toUpperCase()}] ${finding.summary}** (\`${finding.ruleId}\` · ${finding.category})`,
    pageUrl ? `- URL: ${pageUrl}` : '',
    `- Selector: \`${finding.selector}\``,
    location ? `- Source: \`${location}\`` : '',
    finding.failureSummary ? `- Remediation: ${finding.failureSummary}` : '',
    finding.snippet ? `- HTML: \`${clip(finding.snippet.replace(/\s+/g, ' ').trim(), 220)}\`` : '',
    finding.helpUrl ? `- Reference: ${finding.helpUrl}` : ''
  ]
    .filter(Boolean)
    .join('\n')
}

export function a11yFindingToContextCard(
  finding: A11yFinding,
  pageUrl?: string | null
): ContextCard {
  const location = formatA11yLocation(finding)
  return {
    id: `a11y-${finding.ruleId}-${finding.selector}`,
    type: 'insight',
    title: `a11y (${finding.impact}): ${clip(finding.summary, 56)}`,
    summary: `${finding.ruleId} on ${finding.selector}`,
    content: finding,
    preview: formatA11yFindingMarkdown(finding, pageUrl),
    source: {
      panelId: 'insights',
      metadata: {
        category: 'a11y',
        ruleId: finding.ruleId,
        impact: finding.impact,
        selector: finding.selector,
        ...(location ? { sourceLocation: location } : {}),
        ...(pageUrl ? { url: pageUrl } : {})
      }
    },
    pinned: true,
    createdAt: Date.now(),
    hint: 'fix this accessibility issue'
  }
}

/** Convert a set of visible accessibility findings into a single pinned Chat context card. */
export function a11yFindingsBatchToContextCard(
  findings: A11yFinding[],
  pageUrl?: string | null
): ContextCard {
  const preview = [
    pageUrl ? `Page: ${pageUrl}` : '',
    `Accessibility audit (${findings.length} finding${findings.length === 1 ? '' : 's'}):`,
    '',
    ...findings.map((f, i) => `${i + 1}. ${formatA11yFindingMarkdown(f)}`)
  ]
    .filter((line, i, arr) => line !== '' || (i > 0 && arr[i - 1] !== ''))
    .join('\n')

  return {
    id: `a11y-batch-${Date.now()}`,
    type: 'insight',
    title: `a11y audit: ${findings.length} finding${findings.length === 1 ? '' : 's'}`,
    summary: findings
      .slice(0, 3)
      .map((f) => f.ruleId)
      .join(', '),
    content: { url: pageUrl ?? null, findings },
    preview,
    source: {
      panelId: 'insights',
      metadata: {
        category: 'a11y',
        count: findings.length,
        ...(pageUrl ? { url: pageUrl } : {})
      }
    },
    pinned: true,
    createdAt: Date.now(),
    hint: 'fix these accessibility issues'
  }
}
