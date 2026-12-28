import { describe, expect, it } from 'vitest'
import { presentHover } from './hoverPresentation'

/**
 * The Godot fixtures below are verbatim `textDocument/hover` payloads captured
 * from a running Godot 4.7 editor, not invented shapes.
 */
const GODOT_METHOD =
  '\tfunc place_card(card: CardInstance, row: int, col: int) -> bool\n\n' +
  'Places a card on the board at (row, col). Returns false if the cell is not playable ' +
  '(occupied or stone tile).\n\n' +
  'Defined in [res://scripts/systems/grid_board.gd](file:///p/scripts/systems/grid_board.gd)'

const GODOT_NATIVE =
  '\t<Native> class RefCounted extends Object\n\n' +
  'Base class for reference-counted objects.\n' +
  'Base class for any object that keeps a reference count.\n\n'

const GODOT_UNDOCUMENTED =
  '\tconst BOARD_SIZE: int = 4\n\n' +
  'Defined in [res://scripts/data/match_state.gd](file:///p/scripts/data/match_state.gd)'

describe('presentHover', () => {
  it('pulls Godot’s tab-indented signature out and tags it with the language', () => {
    const { signature, body, origin } = presentHover(GODOT_METHOD, 'gdscript')

    expect(signature).toBe(
      '```gdscript\nfunc place_card(card: CardInstance, row: int, col: int) -> bool\n```'
    )
    expect(body).toBe(
      'Places a card on the board at (row, col). Returns false if the cell is not playable ' +
        '(occupied or stone tile).'
    )
    expect(origin).toEqual({
      prefix: 'Defined in',
      label: 'res://scripts/systems/grid_board.gd',
      target: 'file:///p/scripts/systems/grid_board.gd'
    })
  })

  it('keeps a native class’s inheritance line and its multi-line docs', () => {
    const { signature, body, origin } = presentHover(GODOT_NATIVE, 'gdscript')

    // `extends Object` is the only inheritance Godot volunteers over LSP, so it
    // must survive into the signature rather than being trimmed as noise.
    expect(signature).toContain('class RefCounted extends Object')
    expect(body).toBe(
      'Base class for reference-counted objects.\n' +
        'Base class for any object that keeps a reference count.'
    )
    expect(origin).toBeNull()
  })

  it('handles a symbol with provenance but no documentation', () => {
    const { signature, body, origin } = presentHover(GODOT_UNDOCUMENTED, 'gdscript')

    expect(signature).toBe('```gdscript\nconst BOARD_SIZE: int = 4\n```')
    // No prose at all — the tooltip renders two regions, not an empty middle.
    expect(body).toBe('')
    expect(origin?.label).toBe('res://scripts/data/match_state.gd')
  })

  it('respects a language the server tagged itself', () => {
    // A Vue hover may quote TypeScript; the server knows better than we do.
    const { signature } = presentHover('```typescript\nconst a: number\n```\n\nDocs.', 'vue')
    expect(signature).toBe('```typescript\nconst a: number\n```')
  })

  it('tags a fenced block the server left untagged', () => {
    const { signature } = presentHover('```\nfn main()\n```\n\nDocs.', 'rust')
    expect(signature).toBe('```rust\nfn main()\n```')
  })

  it('leaves the fence untagged when the language is unknown', () => {
    const { signature } = presentHover('\tproc thing()', null)
    expect(signature).toBe('```\nproc thing()\n```')
  })

  it('drops rust-analyzer’s rule between signature and docs', () => {
    // The horizontal rule is dropped: it separated two things that are now separate regions, and
    // left in, it would render as a stray line above the prose.
    const { signature, body } = presentHover(
      '```rust\nfn push(&mut self, value: T)\n```\n\n---\n\nAppends an element.',
      'rust'
    )
    expect(signature).toBe('```rust\nfn push(&mut self, value: T)\n```')
    expect(body).toBe('Appends an element.')
  })

  it('leaves prose-only hovers as one body region', () => {
    const { signature, body, origin } = presentHover('Just some prose.', 'gdscript')
    expect(signature).toBeNull()
    expect(body).toBe('Just some prose.')
    expect(origin).toBeNull()
  })

  it('does not mistake a sentence that ends in a link for provenance', () => {
    const md = '\tfunc f()\n\nSee the [manual](https://example.com) for the full story on this.'
    const { body, origin } = presentHover(md, 'gdscript')
    expect(origin).toBeNull()
    expect(body).toContain('See the [manual]')
  })

  it('keeps a code block that is not the first thing as part of the body', () => {
    const md = '\tfunc f()\n\nExample:\n\n```gdscript\nf()\n```'
    const { signature, body } = presentHover(md, 'gdscript')
    expect(signature).toBe('```gdscript\nfunc f()\n```')
    expect(body).toContain('```gdscript\nf()\n```')
  })

  it('leaves the fence at three ticks for inline backticks', () => {
    // Godot quotes engine identifiers with backticks in some `detail` strings.
    // Inline runs cannot close a fence, so widening for them would be noise.
    const { signature } = presentHover('\tfunc f() # see `Object.free`', 'gdscript')
    expect(signature).toBe('```gdscript\nfunc f() # see `Object.free`\n```')
  })

  it('lengthens the fence when a line would close it early', () => {
    const { signature } = presentHover('\t```\n\tnested', 'gdscript')
    expect(signature).toBe('````gdscript\n```\nnested\n````')
  })

  it('survives CRLF payloads', () => {
    const { signature, body } = presentHover('\tfunc f()\r\n\r\nDocs.', 'gdscript')
    expect(signature).toBe('```gdscript\nfunc f()\n```')
    expect(body).toBe('Docs.')
  })

  it('treats an empty code block as no signature', () => {
    const { signature, body } = presentHover('```\n\n```\n\nDocs.', 'gdscript')
    expect(signature).toBeNull()
    expect(body).toContain('Docs.')
  })
})
