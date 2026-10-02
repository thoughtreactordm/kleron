import type { Editor } from '@tiptap/core'
import { firstTextMatch } from '@shared/textSearch'

type PMNode = Editor['state']['doc']

/**
 * The first hit for a search query in a ProseMirror doc, as a selectable range:
 * the whole phrase anywhere in the doc if it appears, else the first block's
 * earliest term. Matches are found within a textblock, across its marks.
 */
export function findDocMatch(doc: PMNode, terms: string[]): { from: number; to: number } | null {
  const passes = terms.length > 1 ? [[terms.join(' ')], terms] : [terms]
  for (const needles of passes) {
    let range: { from: number; to: number } | null = null
    doc.descendants((node, pos) => {
      if (range) return false
      if (!node.isTextblock) return true
      const hit = firstTextMatch(node.textContent, needles)
      if (hit) {
        range = {
          from: textOffsetToPos(node, pos, hit.index, false),
          to: textOffsetToPos(node, pos, hit.index + hit.length, true)
        }
      }
      return false
    })
    if (range) return range
  }
  return null
}

/** Doc position of a `textContent` offset inside the textblock at `pos`. */
function textOffsetToPos(block: PMNode, pos: number, offset: number, isEnd: boolean): number {
  let seen = 0
  let result = pos + block.nodeSize - 1
  let found = false
  block.forEach((child, childOffset) => {
    if (found || !child.isText) return
    const len = child.text!.length
    // An end offset at a node boundary belongs to the node it closes.
    if (isEnd ? offset <= seen + len : offset < seen + len) {
      result = pos + 1 + childOffset + (offset - seen)
      found = true
    }
    seen += len
  })
  return result
}
