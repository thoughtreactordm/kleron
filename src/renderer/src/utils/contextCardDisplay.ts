import type { ContextCard, ContextCardType } from '@shared/contextCards'
import type { RequestContextPin } from '@shared/familiar/types'
import type { ChatMessagePart } from '../types/chat'
import { downscaleImageDataUrl } from './imageScale'

export const CONTEXT_CARD_ICONS: Record<ContextCardType, string> = {
  file: 'i-lucide-file',
  'code-selection': 'i-lucide-code',
  'terminal-output': 'i-lucide-terminal',
  'element-selection': 'i-lucide-mouse-pointer',
  insight: 'i-lucide-lightbulb',
  'git-diff': 'i-lucide-git-branch',
  'kanban-card': 'i-lucide-kanban',
  'widget-output': 'i-lucide-layout-grid',
  image: 'i-lucide-image',
  'pasted-text': 'i-lucide-clipboard-paste'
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
  'pasted-text': 'Pasted Text'
}

const EXCERPT_MAX_LINES = 8
const EXCERPT_MAX_CHARS = 600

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
    filePath: isDirectory ? undefined : filePath,
    line: typeof meta.startLine === 'number' ? meta.startLine : undefined,
    isDirectory: isDirectory || undefined,
    thumbnailDataUri
  }
}

/**
 * A pinned card as a Familiar request keeps it (SK10): what it is and what it's
 * called, plus an image's attachment path. Never its content.
 */
export function contextCardSnapshot(card: ContextCard, imagePath?: string): RequestContextPin {
  return {
    type: card.type,
    title: card.title,
    ...(card.summary && { summary: card.summary }),
    ...(card.type === 'image' && imagePath && { path: imagePath })
  }
}
