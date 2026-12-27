export const CONTEXT_CARD_MIME = 'application/x-kleron-context-card'

export type ContextCardType =
  | 'file'
  | 'code-selection'
  | 'terminal-output'
  | 'element-selection'
  | 'insight'
  | 'git-diff'
  | 'kanban-card'
  | 'widget-output'
  | 'image'
  | 'pasted-text'
  /** An element of another chat a spin-off was started from (WS65-3). */
  | 'chat-excerpt'
  /** A kanban card or wiki doc a widget picked (`RecordRef` in `source.metadata.ref`, W6). */
  | 'entity'
  /** Scrubbed diagnostics snapshot attached to a Bug Report chat (WS56-9). */
  | 'bug-report'
  /** A project check run (Checks panel row) pinned as concise context. */
  | 'check-run'

/**
 * Per-type default intent for pinned context cards (WS10-5).
 * Shown as an editable hint chip; silent on send unless the user customizes it.
 */
export const CARD_INTENT_DEFAULTS: Record<ContextCardType, string> = {
  'kanban-card': 'work this card',
  file: 'review this',
  'code-selection': 'review this',
  'git-diff': 'review this',
  image: 'analyze this',
  'terminal-output': 'fix this',
  'element-selection': 'fix this',
  'pasted-text': 'reference this',
  'chat-excerpt': 'look into this',
  insight: 'reference this',
  'widget-output': 'reference this',
  entity: 'reference this',
  'bug-report': 'draft a bug report',
  'check-run': 'fix this'
}

export interface ContextCardSource {
  panelId: string
  metadata: Record<string, unknown>
}

export interface ContextCard {
  id: string
  type: ContextCardType
  title: string
  summary: string
  content: unknown
  preview?: string
  source: ContextCardSource
  pinned: boolean
  createdAt: number
  /**
   * Inferred send intent for this pin (WS10-5).
   * Defaults to {@link CARD_INTENT_DEFAULTS}[type] when omitted on add.
   * Empty string = user cleared the hint (omit intent).
   */
  hint?: string
}

export function defaultHintFor(type: ContextCardType): string {
  return CARD_INTENT_DEFAULTS[type]
}

/** Effective hint for a card. Empty string means the user omitted intent. */
export function resolveCardHint(card: Pick<ContextCard, 'type' | 'hint'>): string {
  if (card.hint !== undefined) return card.hint
  return CARD_INTENT_DEFAULTS[card.type]
}

export function isCustomCardHint(card: Pick<ContextCard, 'type' | 'hint'>): boolean {
  const hint = resolveCardHint(card).trim()
  if (!hint) return false
  return hint !== CARD_INTENT_DEFAULTS[card.type]
}
