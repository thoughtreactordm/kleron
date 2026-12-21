// =============================================================================
// Browser Review Tray — Pure Formatting & Overlay Pin Helpers (WS66-4)
// =============================================================================
// Node-testable pure helpers for rendering BrowserAnnotationItems to structured
// Markdown (Chat composer & Kanban card body), deriving Kanban titles and
// priority, and projecting tray items into on-page overlay pins.
// =============================================================================

import type { KanbanPriority } from '../kanban'
import type {
  AnnotationOverlayPin,
  BrowserAnnotationDomNode,
  BrowserAnnotationItem,
  BrowserAnnotationRect,
  BrowserAnnotationSourceBinding
} from './annotations'

const MAX_KANBAN_TITLE_LEN = 88
const MAX_SNIPPET_INLINE_LEN = 180

export function formatSourceBindingRef(
  binding?: BrowserAnnotationSourceBinding | null
): string | null {
  if (!binding?.file) return null
  const loc = `${binding.file}:${binding.line}${binding.column != null ? `:${binding.column}` : ''}`
  return binding.componentName ? `${loc} (${binding.componentName})` : loc
}

export function formatAnnotationRect(rect?: BrowserAnnotationRect | null): string | null {
  if (!rect) return null
  const w = Math.round(rect.w)
  const h = Math.round(rect.h)
  if (w === 0 && h === 0) return null
  return `x: ${Math.round(rect.x)}, y: ${Math.round(rect.y)}, ${w}×${h}`
}

function formatSnippetBlock(snippet: string): string {
  const trimmed = snippet.trim()
  if (!trimmed) return ''
  if (trimmed.length <= MAX_SNIPPET_INLINE_LEN && !trimmed.includes('\n')) {
    return `\`${trimmed.replace(/`/g, "'")}\``
  }
  const body = trimmed.length > 600 ? `${trimmed.slice(0, 600)}…` : trimmed
  return `\n\`\`\`html\n${body}\n\`\`\``
}

function pushNodeDetails(lines: string[], node: BrowserAnnotationDomNode, prefix: string): void {
  lines.push(`${prefix}- **Selector:** \`${node.selector}\``)
  const sourceRef = formatSourceBindingRef(node.sourceBinding)
  if (sourceRef) {
    lines.push(`${prefix}- **Source:** \`${sourceRef}\``)
  }
  const rectRef = formatAnnotationRect(node.rect)
  if (rectRef) {
    lines.push(`${prefix}- **Bounds:** ${rectRef}`)
  }
  const snippet = formatSnippetBlock(node.htmlSnippet)
  if (snippet) {
    lines.push(
      snippet.startsWith('\n')
        ? `${prefix}- **HTML:**${snippet.replace(/\n/g, `\n${prefix}  `)}`
        : `${prefix}- **HTML:** ${snippet}`
    )
  }
}

export function formatReviewItemMarkdown(
  item: BrowserAnnotationItem,
  opts?: { defaultPageUrl?: string | null; imagePathOverrides?: Record<string, string> }
): string {
  const lines: string[] = []
  const defaultNorm = normalizeUrlForPinMatch(opts?.defaultPageUrl)
  const itemNorm = normalizeUrlForPinMatch(item.pageUrl)
  const includeUrl = Boolean(item.pageUrl && (!defaultNorm || itemNorm !== defaultNorm))

  if (item.kind === 'dom-nodes') {
    if (item.nodes.length === 1) {
      const node = item.nodes[0]
      lines.push(`### ${item.index}. DOM Pin — \`${node.selector}\``)
      if (item.note.trim()) lines.push(`- **Note:** ${item.note.trim()}`)
      if (item.a11y) {
        lines.push(
          `- **Accessibility:** [${item.a11y.impact.toUpperCase()}] \`${item.a11y.ruleId}\` — ${item.a11y.summary}` +
            (item.a11y.helpUrl ? ` ([docs](${item.a11y.helpUrl}))` : '')
        )
      }
      pushNodeDetails(lines, node, '')
    } else {
      lines.push(`### ${item.index}. Multi-Node DOM Pin (${item.nodes.length} elements)`)
      if (item.note.trim()) lines.push(`- **Note:** ${item.note.trim()}`)
      if (item.a11y) {
        lines.push(
          `- **Accessibility:** [${item.a11y.impact.toUpperCase()}] \`${item.a11y.ruleId}\` — ${item.a11y.summary}` +
            (item.a11y.helpUrl ? ` ([docs](${item.a11y.helpUrl}))` : '')
        )
      }
      item.nodes.forEach((node, i) => {
        lines.push(`- **Pin ${item.index}.${i + 1}:** \`${node.selector}\``)
        const sourceRef = formatSourceBindingRef(node.sourceBinding)
        if (sourceRef) lines.push(`  - **Source:** \`${sourceRef}\``)
        const rectRef = formatAnnotationRect(node.rect)
        if (rectRef) lines.push(`  - **Bounds:** ${rectRef}`)
        const snippet = formatSnippetBlock(node.htmlSnippet)
        if (snippet) {
          lines.push(
            snippet.startsWith('\n')
              ? `  - **HTML:**${snippet.replace(/\n/g, '\n    ')}`
              : `  - **HTML:** ${snippet}`
          )
        }
      })
    }
    if (includeUrl) lines.push(`- **URL:** ${item.pageUrl}`)
    return lines.join('\n')
  }

  if (item.kind === 'text-highlight') {
    lines.push(`### ${item.index}. Highlighted Text`)
    for (const qLine of item.quote.split('\n')) {
      lines.push(`> ${qLine}`)
    }
    if (item.note.trim()) lines.push(`- **Note:** ${item.note.trim()}`)
    lines.push(`- **Selector:** \`${item.selector}\``)
    const sourceRef = formatSourceBindingRef(item.sourceBinding)
    if (sourceRef) lines.push(`- **Source:** \`${sourceRef}\``)
    if (includeUrl) lines.push(`- **URL:** ${item.pageUrl}`)
    return lines.join('\n')
  }

  // Micro-recording format (WS66-5).
  const durationSec = (item.durationMs / 1000).toFixed(1)
  lines.push(
    `### ${item.index}. Micro-Recording (${durationSec}s @ ${item.fps} fps, ${item.scope})`
  )
  if (item.scope === 'region' && item.cropRect) {
    const regionRef = formatAnnotationRect(item.cropRect)
    if (regionRef) lines.push(`- **Region:** ${regionRef}`)
  }
  if (item.note.trim()) lines.push(`- **Note:** ${item.note.trim()}`)
  if (item.annotatedFrames.length > 0) {
    lines.push('- **Frames:**')
    for (const frame of item.annotatedFrames) {
      const resolvedPath = opts?.imagePathOverrides?.[frame.imagePath] ?? frame.imagePath
      lines.push(
        `  - Frame ${frame.frameIndex} (${frame.timestampMs}ms): ${frame.caption || 'Key frame'} — \`${resolvedPath}\``
      )
    }
  }
  if (item.correlatedEvents.length > 0) {
    lines.push('- **Events:**')
    for (const ev of item.correlatedEvents) {
      lines.push(`  - [${ev.source}] ${ev.timestampMs}ms: ${ev.summary}`)
    }
  }
  if (includeUrl) lines.push(`- **URL:** ${item.pageUrl}`)
  return lines.join('\n')
}

export function formatReviewBundleMarkdown(
  items: readonly BrowserAnnotationItem[],
  opts?: { pageUrl?: string | null; heading?: string; imagePathOverrides?: Record<string, string> }
): string {
  if (items.length === 0) return ''
  const defaultHeading = `Browser Review (${items.length} ${items.length === 1 ? 'item' : 'items'})`
  const headerLines = [`## ${opts?.heading ?? defaultHeading}`]
  if (opts?.pageUrl) {
    headerLines.push(`Page: ${opts.pageUrl}`)
  }
  const sections = items.map((item) =>
    formatReviewItemMarkdown(item, {
      defaultPageUrl: opts?.pageUrl,
      imagePathOverrides: opts?.imagePathOverrides
    })
  )
  return `${headerLines.join('\n')}\n\n${sections.join('\n\n')}`
}

function truncateTitle(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= MAX_KANBAN_TITLE_LEN) return collapsed
  return `${collapsed.slice(0, MAX_KANBAN_TITLE_LEN - 1).trimEnd()}…`
}

function shortPathname(url?: string | null): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : parsed.host || null
  } catch {
    return null
  }
}

export function deriveReviewKanbanTitle(
  items: readonly BrowserAnnotationItem[],
  opts?: { pageUrl?: string | null }
): string {
  if (items.length === 0) return 'Browser review'
  if (items.length === 1) {
    const item = items[0]
    const firstNoteLine = item.note
      .split('\n')
      .map((l) => l.trim())
      .find(Boolean)
    if (firstNoteLine) return truncateTitle(firstNoteLine)

    if (item.kind === 'dom-nodes') {
      const firstNode = item.nodes[0]
      if (item.a11y) {
        return truncateTitle(
          `Fix ${item.a11y.ruleId}${firstNode ? ` (${firstNode.selector})` : ''}`
        )
      }
      const label = firstNode?.sourceBinding?.componentName ?? firstNode?.selector ?? 'element'
      return truncateTitle(`UI review: ${label}`)
    }
    if (item.kind === 'text-highlight') {
      const quotePreview =
        item.quote.length > 56 ? `${item.quote.slice(0, 55).trimEnd()}…` : item.quote
      return truncateTitle(`Update copy: "${quotePreview}"`)
    }
    return truncateTitle(`Browser recording review (${(item.durationMs / 1000).toFixed(1)}s)`)
  }
  const pathPart = shortPathname(opts?.pageUrl ?? items[0].pageUrl)
  return truncateTitle(
    `Browser review (${items.length} annotations)${pathPart ? ` — ${pathPart}` : ''}`
  )
}

export function deriveReviewKanbanPriority(
  items: readonly BrowserAnnotationItem[]
): KanbanPriority {
  for (const item of items) {
    if (
      item.kind === 'dom-nodes' &&
      (item.a11y?.impact === 'critical' || item.a11y?.impact === 'serious')
    ) {
      return 'high'
    }
  }
  return 'medium'
}

export function normalizeUrlForPinMatch(url?: string | null): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    const pathname =
      parsed.pathname.length > 1 && parsed.pathname.endsWith('/')
        ? parsed.pathname.slice(0, -1)
        : parsed.pathname
    return `${parsed.origin}${pathname}${parsed.hash}`
  } catch {
    return trimmed
  }
}

export function buildAnnotationOverlayPins(
  items: readonly BrowserAnnotationItem[],
  opts?: {
    activeTabId?: string | null
    activePageUrl?: string | null
    activeItemId?: string | null
  }
): AnnotationOverlayPin[] {
  const activeUrlNorm = normalizeUrlForPinMatch(opts?.activePageUrl)
  const pins: AnnotationOverlayPin[] = []

  for (const item of items) {
    if (item.kind === 'micro-recording') continue

    if (opts?.activeTabId && item.tabId && item.tabId !== opts.activeTabId) {
      continue
    }
    if (activeUrlNorm && item.pageUrl) {
      const itemUrlNorm = normalizeUrlForPinMatch(item.pageUrl)
      if (itemUrlNorm && itemUrlNorm !== activeUrlNorm) continue
    }

    if (item.kind === 'dom-nodes') {
      if (item.nodes.length === 0) continue
      pins.push({
        itemId: item.id,
        index: item.index,
        kind: 'dom-nodes',
        active: item.id === opts?.activeItemId,
        targets: item.nodes.map((node, i) => ({
          label: item.nodes.length === 1 ? String(item.index) : `${item.index}.${i + 1}`,
          selector: node.selector
        }))
      })
    } else {
      pins.push({
        itemId: item.id,
        index: item.index,
        kind: 'text-highlight',
        active: item.id === opts?.activeItemId,
        targets: [
          {
            label: String(item.index),
            selector: item.selector,
            quote: item.quote
          }
        ]
      })
    }
  }

  return pins
}
