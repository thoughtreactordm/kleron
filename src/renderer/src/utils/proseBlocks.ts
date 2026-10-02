/**
 * Block-level helpers for the Prose panel's WYSIWYG editor (WS27-12): moving
 * the caret's block with Alt+↑/↓, and the anchor "Copy link to heading" uses.
 * Pure ProseMirror state, so they run without a DOM.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'

// A caret in a list moves its item, matching what the drag handle grabs there.
const ITEM_TYPES = new Set(['listItem', 'taskItem'])

/** Start of the caret's block: its innermost list item, else its top-level block. */
export function currentBlockPos(state: EditorState): number | null {
  const { selection } = state
  if (selection instanceof NodeSelection) return selection.from
  const { $from } = selection
  for (let depth = $from.depth; depth > 0; depth--) {
    if (ITEM_TYPES.has($from.node(depth).type.name)) return $from.before(depth)
  }
  return $from.depth > 0 ? $from.before(1) : null
}

/**
 * Swap the caret's block with its previous or next sibling, keeping the caret
 * where it was in the block. Null at the edge of its parent.
 */
export function moveBlock(state: EditorState, direction: 'up' | 'down'): Transaction | null {
  const pos = currentBlockPos(state)
  if (pos === null) return null
  const node = state.doc.nodeAt(pos)
  const $pos = state.doc.resolve(pos)
  const index = $pos.index()
  const siblingIndex = direction === 'up' ? index - 1 : index + 1
  if (!node || siblingIndex < 0 || siblingIndex >= $pos.parent.childCount) return null
  const sibling = $pos.parent.child(siblingIndex)

  const end = pos + node.nodeSize
  const start = direction === 'up' ? pos - sibling.nodeSize : pos + sibling.nodeSize
  const shift = start - pos
  const tr = state.tr.delete(pos, end).insert(start, node)

  const { selection } = state
  if (selection instanceof NodeSelection) {
    tr.setSelection(NodeSelection.create(tr.doc, selection.from + shift))
  } else {
    // A selection running past the block collapses to its start.
    const to = selection.to <= end ? selection.to : selection.from
    tr.setSelection(TextSelection.create(tr.doc, selection.from + shift, to + shift))
  }
  return tr.scrollIntoView()
}

/** GitHub-style anchor for heading text: the `#fragment` GFM viewers generate. */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

/**
 * Anchor of the heading at `pos`, numbered `-1`, `-2`… for repeats of an
 * earlier heading the way GitHub does. Null when `pos` is not a heading.
 */
export function headingAnchor(doc: PMNode, pos: number): string | null {
  const target = doc.nodeAt(pos)
  if (target?.type.name !== 'heading') return null
  const slug = headingSlug(target.textContent)
  let repeats = 0
  doc.descendants((node, nodePos) => {
    if (nodePos >= pos) return false
    if (node.type.name === 'heading' && headingSlug(node.textContent) === slug) repeats++
    return true
  })
  return repeats ? `${slug}-${repeats}` : slug
}
