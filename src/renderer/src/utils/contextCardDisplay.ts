import type { ContextCard, ContextCardType } from '@shared/contextCards'
import type { ChatMessagePart } from '../types/chat'
import { downscaleImageDataUrl } from './imageScale'

export const CONTEXT_CARD_ICONS: Record<ContextCardType, string> = {
  file: 'i-tabler-file',
  'code-selection': 'i-tabler-code',
  'terminal-output': 'i-tabler-terminal-2',
  'element-selection': 'i-tabler-pointer',
  insight: 'i-tabler-bulb',
  'git-diff': 'i-tabler-git-branch',
  'kanban-card': 'i-tabler-layout-kanban',
  'widget-output': 'i-tabler-layout-grid',
  image: 'i-tabler-photo',
  'pasted-text': 'i-tabler-clipboard-text',
  'chat-excerpt': 'i-tabler-message-2',
  entity: 'i-tabler-table-options',
  'bug-report': 'i-tabler-bug',
  'check-run': 'i-tabler-shield-check'
}

export const CONTEXT_CARD_LABELS: Record<ContextCardType, string> = {
  file: 'File',
  'code-selection': 'Code',
  'terminal-output': 'Terminal',
  'element-selection': 'Element',
  insight: 'Insight',
  'git-diff': 'Git Diff',
  'kanban-card': 'Card',
  'widget-output': 'Widget',
  image: 'Image',
  'pasted-text': 'Pasted Text',
  'chat-excerpt': 'Chat Excerpt',
  entity: 'Record',
  'bug-report': 'Bug Report',
  'check-run': 'Check Run'
}

/** Card types whose content renders with syntax highlighting rather than plain prose. */
export const CODE_CONTEXT_CARD_TYPES: ReadonlySet<ContextCardType> = new Set([
  'code-selection',
  'file',
  'git-diff'
])

/** True for context card types suitable for the plain-text expand modal. */
export function isPlainTextContextCardType(type: ContextCardType): boolean {
  return !CODE_CONTEXT_CARD_TYPES.has(type) && type !== 'image' && type !== 'kanban-card'
}

const EXCERPT_MAX_LINES = 8
const EXCERPT_MAX_CHARS = 600
export const FULL_TEXT_MAX_CHARS = 65_536

function excerptOf(text: string): string {
  // Strip leading blank lines only — code indentation is meaningful.
  const normalized = text.replace(/^\s*\n/, '').trimEnd()
  let out = normalized.split('\n').slice(0, EXCERPT_MAX_LINES).join('\n')
  if (out.length > EXCERPT_MAX_CHARS) out = out.slice(0, EXCERPT_MAX_CHARS)
  return out.length < normalized.length ? `${out.trimEnd()}…` : out
}

/**
 * Snapshot a pinned context card into a `context-card` transcript part.
 * Kanban cards and images return null — they have dedicated parts
 * (`kanbanContextCardToPart`, `imageCardToPart`).
 */
export async function contextCardToPart(
  card: ContextCard
): Promise<Extract<ChatMessagePart, { type: 'context-card' }> | null> {
  if (card.type === 'kanban-card' || card.type === 'image') return null
  const meta = (card.source?.metadata ?? {}) as Record<string, unknown>
  const filePath = typeof meta.filePath === 'string' ? meta.filePath : undefined
  const isDirectory = meta.type === 'directory'

  // Git diffs and explorer pins carry a path (or commit line), not content —
  // the title and summary already say everything.
  const rawText =
    card.preview ?? (typeof card.content === 'string' ? card.content : undefined) ?? ''
  const excerpt =
    card.type === 'git-diff' || rawText.trim() === '' || rawText === filePath
      ? undefined
      : excerptOf(rawText)

  // Preserve full raw text for expandable plain-text cards (e.g. pasted text)
  // only when the full string is longer than the bounded excerpt, capped at
  // 64 KB so SQLite and transcript loads stay lean.
  const fullSource =
    typeof card.content === 'string' && card.content.length > 0 ? card.content : rawText
  const normalizedFull = fullSource.replace(/^\s*\n/, '').trimEnd()
  const fullText =
    !filePath && isPlainTextContextCardType(card.type) && excerpt && normalizedFull !== excerpt
      ? fullSource.length > FULL_TEXT_MAX_CHARS
        ? `${fullSource.slice(0, FULL_TEXT_MAX_CHARS)}…`
        : fullSource
      : undefined

  // Drop summaries that only restate the start of the excerpt (terminal and
  // selection pins summarize with a content prefix).
  const summaryStem = card.summary.replace(/(\.\.\.|…)$/, '').trim()
  const summary =
    summaryStem && !(excerpt && rawText.trimStart().startsWith(summaryStem))
      ? card.summary
      : undefined

  const screenshot = meta.screenshotDataUri
  const thumbnailDataUri =
    typeof screenshot === 'string' ? await downscaleImageDataUrl(screenshot) : undefined

  return {
    type: 'context-card',
    cardType: card.type,
    title: card.title,
    summary,
    excerpt,
    fullText,
    filePath: isDirectory ? undefined : filePath,
    line: typeof meta.startLine === 'number' ? meta.startLine : undefined,
    isDirectory: isDirectory || undefined,
    thumbnailDataUri
  }
}
