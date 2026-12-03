import { describe, expect, it } from 'vitest'
import { findAnchorElement } from '../useSpecChips'

/** Rendered wiki markup with a section chip mounted after each anchor, as WikiReadView does. */
function render(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

const chip = '<span data-spec-chip="">1 card</span>'

describe('findAnchorElement', () => {
  it('finds a heading block id with a section chip mounted after it', () => {
    const root = render(`<h2>Intro</h2><h3>Quoting ^quoting${chip}</h3>`)
    expect(findAnchorElement(root, { kind: 'block', id: 'quoting' })?.tagName).toBe('H3')
  })

  it('finds a decision cell with a section chip mounted in it', () => {
    const root = render(`<table><tr><td>D1${chip}</td><td>Stream rows.</td></tr></table>`)
    expect(findAnchorElement(root, { kind: 'decision', id: 'd1' })?.tagName).toBe('TD')
  })

  it('returns null when the anchor is not in the doc', () => {
    const root = render(`<h3>Quoting ^quoting${chip}</h3>`)
    expect(findAnchorElement(root, { kind: 'block', id: 'missing' })).toBeNull()
  })
})
