import { describe, expect, it } from 'vitest'
import MarkdownIt from 'markdown-it'
import { blockIdPlugin } from '@renderer/utils/markdownBlockId'
import { findAnchorElement } from '../useSpecChips'

const md = new MarkdownIt().use(blockIdPlugin)
const chip = '<span data-spec-chip="">1 card</span>'

/** Wiki markdown rendered as the read view does, with a section chip mounted in each anchor. */
function render(src: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = md.render(src)
  for (const el of root.querySelectorAll('[data-block-id], td:first-child')) {
    el.insertAdjacentHTML('beforeend', chip)
  }
  return root
}

describe('findAnchorElement', () => {
  it('finds a heading block id, which the reader no longer shows', () => {
    const root = render('## Intro\n\n### Quoting ^quoting')
    const el = findAnchorElement(root, { kind: 'block', id: 'quoting' })
    expect(el?.tagName).toBe('H3')
    expect(el?.textContent).not.toContain('^quoting')
  })

  it('finds the innermost list item that carries the id', () => {
    const root = render('- outer\n  - inner ^inner')
    expect(findAnchorElement(root, { kind: 'block', id: 'inner' })?.textContent).toMatch(/^inner/)
  })

  it('finds a decision cell with a section chip mounted in it', () => {
    const root = render('| Id | Decision |\n| - | - |\n| D1 | Stream rows. |')
    expect(findAnchorElement(root, { kind: 'decision', id: 'd1' })?.tagName).toBe('TD')
  })

  it('returns null when the anchor is not in the doc', () => {
    const root = render('### Quoting ^quoting')
    expect(findAnchorElement(root, { kind: 'block', id: 'missing' })).toBeNull()
  })
})
