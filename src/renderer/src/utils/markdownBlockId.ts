// ---------------------------------------------------------------------------
// markdown-it block-id plugin (spec-spec-to-ship K32)
// ---------------------------------------------------------------------------
// An Obsidian block id (`## Heading ^id`, `A paragraph. ^id`) is how a card's
// `specRef` points into a doc, so it stays in the source. Reading, it is noise:
// this plugin takes the trailing `^id` out of the rendered text and stamps it
// on the block's element as `data-block-id`, where the section chips and the
// scroll-to-anchor find it (useSpecChips.findAnchorElement). The id is parsed
// with the same rule anchor resolution uses (`@shared/wikiAnchors`).
// ---------------------------------------------------------------------------

import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import { blockIdOf, stripBlockId } from '@shared/wikiAnchors'

/** The attribute a rendered block carries its id in. */
export const BLOCK_ID_ATTR = 'data-block-id'

/**
 * The token that renders the element an inline run belongs to: its heading,
 * paragraph or cell, or the list item when a tight list hides the paragraph.
 */
function ownerOf(tokens: Token[], inline: number): Token | null {
  const open = tokens[inline - 1]
  if (!open || open.nesting !== 1) return null
  if (open.type === 'paragraph_open' && open.hidden) {
    const item = tokens[inline - 2]
    return item?.type === 'list_item_open' ? item : null
  }
  return open
}

export function blockIdPlugin(md: MarkdownIt): void {
  md.core.ruler.push('block_id', (state) => {
    const { tokens } = state
    tokens.forEach((token, i) => {
      if (token.type !== 'inline' || !token.children?.length) return
      const children = token.children
      const last = children[children.length - 1]
      if (last.type !== 'text') return
      const id = blockIdOf(last.content)
      if (!id) return
      const owner = ownerOf(tokens, i)
      if (!owner) return
      owner.attrSet(BLOCK_ID_ATTR, id)
      last.content = stripBlockId(last.content)
      // An id on its own line ends the paragraph with a now-dangling break.
      if (!last.content) {
        children.pop()
        const prev = children[children.length - 1]
        if (prev?.type === 'softbreak' || prev?.type === 'hardbreak') children.pop()
      }
    })
  })
}
