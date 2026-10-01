// Inline AI actions in Prose (WS27-14): what a run targets, what the model is
// asked, and how its answer lands. Pure ProseMirror and string work, so it is
// testable without an editor; `useProseAi` owns the run and the suggestion UI.

import { Fragment, Slice, type Node as PMNode, type Schema } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import type { JSONContent } from '@tiptap/core'
import type { ProseAiAction } from '@shared/prose'

export const PROSE_AI_LABELS: Record<ProseAiAction, string> = {
  rewrite: 'Rewrite',
  expand: 'Expand',
  summarize: 'Summarize',
  continue: 'Continue writing'
}

export const PROSE_AI_ICONS: Record<ProseAiAction, string> = {
  rewrite: 'i-lucide-wand-sparkles',
  expand: 'i-lucide-unfold-vertical',
  summarize: 'i-lucide-list-collapse',
  continue: 'i-lucide-pen-line'
}

/** Present participle for the running state, e.g. "Rewriting…". */
export const PROSE_AI_PROGRESS: Record<ProseAiAction, string> = {
  rewrite: 'Rewriting',
  expand: 'Expanding',
  summarize: 'Summarizing',
  continue: 'Writing'
}

/** Where a run lands: a range it replaces, or (`from === to`) a position it inserts at. */
export interface ProseAiTarget {
  from: number
  to: number
  /** Markdown of the text the action works on. */
  text: string
  /** Markdown of the enclosing section, for context. */
  section: string
}

type Serialize = (json: JSONContent) => string

function markdownOf(doc: PMNode, from: number, to: number, serialize: Serialize): string {
  if (from >= to) return ''
  const content = doc.slice(from, to).content.toJSON() as JSONContent[] | null
  return serialize({ type: 'doc', content: content ?? [] }).trim()
}

/**
 * The top-level blocks around `pos` from the nearest heading above it to the
 * next heading of the same or a higher level, as a document range.
 */
export function sectionRange(doc: PMNode, pos: number): { from: number; to: number } {
  const index = doc.resolve(Math.min(pos, doc.content.size)).index(0)
  const level = (node: PMNode): number =>
    node.type.name === 'heading' ? (node.attrs.level as number) : 0

  let start = 0
  let startLevel = 0
  for (let i = Math.min(index, doc.childCount - 1); i >= 0; i--) {
    if (level(doc.child(i))) {
      start = i
      startLevel = level(doc.child(i))
      break
    }
  }
  let end = doc.childCount
  for (let i = start + 1; i < doc.childCount; i++) {
    const l = level(doc.child(i))
    if (l && (!startLevel || l <= startLevel)) {
      end = i
      break
    }
  }
  let from = 0
  for (let i = 0; i < start; i++) from += doc.child(i).nodeSize
  let to = from
  for (let i = start; i < end; i++) to += doc.child(i).nodeSize
  return { from, to }
}

/**
 * What `action` works on from the current selection. A selection is used as
 * is; a bare caret takes its whole paragraph (or other text block). Continue
 * writes after the caret's top-level block, from the section up to there.
 * Null when there is nothing to work on (an empty block, or a code block).
 */
export function proseAiTarget(
  state: EditorState,
  action: ProseAiAction,
  serialize: Serialize
): ProseAiTarget | null {
  const { doc, selection } = state
  const { $from, $to, empty } = selection
  if ($from.parent.type.spec.code) return null

  if (action === 'continue') {
    if (doc.childCount === 0) return null
    const at = $to.depth > 0 ? $to.after(1) : $to.pos
    const section = sectionRange(doc, $to.pos)
    const text = markdownOf(doc, section.from, at, serialize)
    if (!text) return null
    return { from: at, to: at, text, section: text }
  }

  let from = selection.from
  let to = selection.to
  if (empty) {
    if (!$from.parent.isTextblock || $from.parent.content.size === 0) return null
    from = $from.start()
    to = $from.end()
  }
  return proseAiRangeTarget(doc, { from, to }, serialize)
}

/** The target for a replacing action over a known range, e.g. when a run is retried. */
export function proseAiRangeTarget(
  doc: PMNode,
  range: { from: number; to: number },
  serialize: Serialize
): ProseAiTarget | null {
  const { from, to } = range
  const text = markdownOf(doc, from, to, serialize)
  if (!text) return null
  const around = sectionRange(doc, from)
  // `to - 1`: a range ending on a block boundary must not pull in the next section.
  const tail = sectionRange(doc, Math.max(from, to - 1))
  return {
    from,
    to,
    text,
    section: markdownOf(doc, around.from, Math.max(around.to, tail.to), serialize)
  }
}

/**
 * What `action` works on from the block menu, for the block at `pos`. On a
 * top-level heading it is the whole section: the body under the heading (the
 * heading itself stays), and Continue writes at the section's end. Any other
 * block is taken whole; Continue writes after its top-level block.
 */
export function proseAiBlockTarget(
  doc: PMNode,
  pos: number,
  action: ProseAiAction,
  serialize: Serialize
): ProseAiTarget | null {
  const node = doc.nodeAt(pos)
  if (!node || node.type.spec.code) return null
  const $pos = doc.resolve(pos)
  const section = sectionRange(doc, pos)

  if (node.type.name === 'heading' && $pos.depth === 0) {
    if (action === 'continue') {
      const text = markdownOf(doc, section.from, section.to, serialize)
      return text ? { from: section.to, to: section.to, text, section: text } : null
    }
    const text = markdownOf(doc, pos + node.nodeSize, section.to, serialize)
    if (!text) return null
    return {
      from: pos + node.nodeSize,
      to: section.to,
      text,
      section: markdownOf(doc, section.from, section.to, serialize)
    }
  }

  if (action === 'continue') {
    const at = $pos.depth === 0 ? pos + node.nodeSize : $pos.after(1)
    const text = markdownOf(doc, section.from, at, serialize)
    return text ? { from: at, to: at, text, section: text } : null
  }
  return proseAiRangeTarget(doc, { from: pos, to: pos + node.nodeSize }, serialize)
}

const ASKS: Record<ProseAiAction, string> = {
  rewrite:
    'Rewrite the TARGET so it reads better: clearer and tighter, with the same meaning, language, tone and markdown structure.',
  expand:
    'Expand the TARGET with more detail, explanation or examples, keeping its voice and markdown structure.',
  summarize: 'Summarize the TARGET concisely, keeping its key points.',
  continue:
    'Continue writing from the end of the TARGET (the doc up to the cursor). Write the next one to three paragraphs that naturally follow. Do not repeat the TARGET.'
}

/** The brief for the delegate: self-contained, since a cheap model won't infer intent. */
export function proseAiPrompt(input: {
  action: ProseAiAction
  target: ProseAiTarget
  /** The user's own instruction from the bubble, e.g. "more formal". */
  instruction?: string
  /** The doc's file name or title, for context. */
  docName?: string
}): string {
  const { action, target, docName } = input
  const instruction = input.instruction?.trim()
  // The first line doubles as the job's label in the Agents panel.
  const lines = [
    `Prose AI: ${PROSE_AI_LABELS[action]}${docName ? ` in ${docName}` : ''}.`,
    'You are editing a markdown document.',
    ASKS[action],
    ...(instruction ? [`The author's instruction: ${instruction}`] : []),
    '',
    'Rules:',
    action === 'continue'
      ? '- Reply with ONLY the new markdown to insert after the TARGET.'
      : '- Reply with ONLY the markdown that replaces the TARGET.',
    '- No preamble, no explanation, and no code fence around the reply.',
    '- Do not use any tools and do not write any files; everything you need is below.',
    '- Markdown style: `-` bullets, `*` emphasis, `**` strong, `#` headings.',
    ''
  ]
  if (action !== 'continue' && target.section && target.section !== target.text) {
    lines.push(
      'SECTION (context only, do not reproduce it):',
      '<section>',
      target.section,
      '</section>',
      ''
    )
  }
  lines.push('TARGET:', '<target>', target.text, '</target>')
  return lines.join('\n')
}

const WRAPPING_FENCE = /^```(?:markdown|md)?[ \t]*\n([\s\S]*?)\n```$/i
const WRAPPING_TAG = /^<target>\n?([\s\S]*?)\n?<\/target>$/

/** The model's answer as insertable markdown: trimmed, unwrapped from a fence or echoed tag. */
export function cleanProseAiResult(text: string): string {
  let out = text.trim()
  out = WRAPPING_FENCE.exec(out)?.[1] ?? out
  out = WRAPPING_TAG.exec(out.trim())?.[1] ?? out
  return out.trim()
}

/**
 * The transaction that accepts a suggestion: replace `from..to` (or insert at
 * `from`) with the parsed markdown. A replacement merges its first and last
 * text blocks into the text around the range, the way a paste does, so a
 * rewritten sentence stays in its paragraph.
 */
export function applyProseAi(
  state: EditorState,
  range: { from: number; to: number },
  json: JSONContent
): Transaction {
  const schema: Schema = state.schema
  const content = Fragment.fromJSON(schema, json.content ?? [])
  const tr = state.tr
  if (range.from === range.to) return tr.insert(range.from, content)
  return tr.replaceRange(range.from, range.to, Slice.maxOpen(content))
}
