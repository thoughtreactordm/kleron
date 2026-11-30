/**
 * Ctrl-click (Cmd-click on macOS) a symbol to jump to its definition, plus the
 * underline that advertises the jump while the modifier is held.
 *
 * Three things are worth knowing about the shape of this:
 *
 *   - **The click is stolen, not shared.** CodeMirror's own `mousedown` would
 *     drag the caret to wherever was clicked, which is exactly the position you
 *     are navigating *away* from, so the handler returns true to claim the
 *     event. It only claims clicks `goToDefinitionAt` can act on, so a
 *     plaintext buffer or a diff pane keeps the stock behaviour. Multi-cursor
 *     is not in the way: `createEditor` moves that to Alt, precisely so this
 *     modifier is free.
 *   - **The underline waits for the server.** It marks the word under the
 *     pointer only once a `definition` request has confirmed there is somewhere
 *     to go. An underline that leads to "No definition found" is a worse lie
 *     than no underline at all, and the round trip is already warm from hover.
 *   - **The modifier is tracked at the window, not the content.** The pointer
 *     can rest over an unfocused editor while the key goes down, so keydown and
 *     keyup are listened for globally and gated on the pointer being inside
 *     this view — which is what makes the underline appear without having to
 *     jiggle the mouse first.
 */

import { isPrimaryModifier } from '@shared/platform'
import { StateEffect, StateField, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type PluginValue,
  type ViewUpdate
} from '@codemirror/view'
import { definitionsAt, goToDefinitionAt } from './navigation'

/** Cmd on macOS — Ctrl-click there is a right-click — and Ctrl everywhere else. */
export function definitionModifierHeld(event: MouseEvent | KeyboardEvent): boolean {
  return isPrimaryModifier(event)
}

// ---------------------------------------------------------------------------
// The underline
// ---------------------------------------------------------------------------

interface LinkRange {
  from: number
  to: number
}

const setLink = StateEffect.define<LinkRange | null>()

const linkMark = Decoration.mark({ class: 'cm-definitionLink' })

/**
 * A state field rather than a plugin-owned `DecorationSet`: the mark is set
 * from an async probe, and a field reached by a dispatched effect redraws on
 * its own, where a field written to behind the view's back would not.
 */
const linkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(links, tr) {
    // Mapping keeps the underline on its word when an edit lands above it.
    links = links.map(tr.changes)
    for (const effect of tr.effects) {
      if (!effect.is(setLink)) continue
      links = effect.value
        ? Decoration.set([linkMark.range(effect.value.from, effect.value.to)])
        : Decoration.none
    }
    return links
  },
  provide: (field) => EditorView.decorations.from(field)
})

const linkTheme = EditorView.theme({
  '.cm-definitionLink': {
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
    cursor: 'pointer'
  }
})

// ---------------------------------------------------------------------------
// The plugin
// ---------------------------------------------------------------------------

class ClickToDefinition implements PluginValue {
  /** Last pointer position, or null while the pointer is outside this view. */
  private pointer: { x: number; y: number } | null = null
  private held = false
  private link: LinkRange | null = null
  /**
   * The word last asked about, whatever the answer was. Without it a word the
   * server has no definition for is re-requested on every pixel of pointer
   * movement across it, since a negative answer leaves no `link` to compare to.
   */
  private probed: LinkRange | null = null
  /** Bumped per probe so a late answer for a word left behind is discarded. */
  private probe = 0

  constructor(private readonly view: EditorView) {
    window.addEventListener('keydown', this.onModifier, true)
    window.addEventListener('keyup', this.onModifier, true)
    window.addEventListener('blur', this.onWindowBlur)
  }

  update(update: ViewUpdate): void {
    // The text under the pointer is no longer what was asked about. Only the
    // memo is dropped: dispatching during an update is forbidden, so the mark
    // itself maps along and the next pointer or key event settles it.
    if (update.docChanged) this.probed = null
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onModifier, true)
    window.removeEventListener('keyup', this.onModifier, true)
    window.removeEventListener('blur', this.onWindowBlur)
  }

  // ── DOM events on the editor ──────────────────────────────────────────────

  pointerMoved(event: MouseEvent): void {
    this.pointer = { x: event.clientX, y: event.clientY }
    this.sync(definitionModifierHeld(event))
  }

  pointerLeft(): void {
    this.pointer = null
    this.sync(false)
  }

  pointerDown(event: MouseEvent): boolean {
    if (event.button !== 0 || !definitionModifierHeld(event)) return false

    const pos = this.view.posAtCoords({ x: event.clientX, y: event.clientY })
    if (pos === null) return false

    // Whether or not the jump finds anything, the underline has served its
    // purpose — leaving it lit under a pointer that has moved on looks stuck.
    const jumped = goToDefinitionAt(this.view, pos)
    if (jumped) this.clear()
    return jumped
  }

  // ── Modifier tracking ─────────────────────────────────────────────────────

  private readonly onModifier = (event: KeyboardEvent): void => {
    if (!this.pointer) return
    this.sync(definitionModifierHeld(event))
  }

  /** Alt-tabbing away with the modifier down would otherwise leave it lit. */
  private readonly onWindowBlur = (): void => {
    this.sync(false)
  }

  // ── The underline state machine ───────────────────────────────────────────

  private sync(held: boolean): void {
    this.held = held
    if (!held || !this.pointer) {
      this.clear()
      return
    }

    const pos = this.view.posAtCoords(this.pointer)
    if (pos === null) {
      this.clear()
      return
    }

    // The word is resolved locally: the server answers with the *target* of the
    // definition, which says nothing about how much of the source to underline.
    const word = this.view.state.wordAt(pos)
    if (!word) {
      this.clear()
      return
    }
    if (this.probed && this.probed.from === word.from && this.probed.to === word.to) return

    const range = { from: word.from, to: word.to }
    const token = ++this.probe
    this.clear()
    this.probed = range
    void definitionsAt(this.view, pos).then((locations) => {
      if (!locations || token !== this.probe || !this.held) return
      this.show(range)
    })
  }

  private show(range: LinkRange): void {
    this.link = range
    this.view.dispatch({ effects: setLink.of(range) })
  }

  /**
   * Drops the memo as well as the mark, so releasing and re-pressing the
   * modifier over the same word asks again rather than sitting there bare.
   */
  private clear(): void {
    this.probed = null
    if (!this.link) return
    this.link = null
    this.view.dispatch({ effects: setLink.of(null) })
  }
}

const clickToDefinitionPlugin = ViewPlugin.fromClass(ClickToDefinition, {
  eventHandlers: {
    mousemove(event) {
      this.pointerMoved(event)
    },
    mouseleave() {
      this.pointerLeft()
    },
    mousedown(event) {
      return this.pointerDown(event)
    }
  }
})

/**
 * Modifier-click navigation for one editor. Safe to install anywhere: in a view
 * with no `lspDocument` facet every path through it is a no-op, so a diff pane
 * and a scratch buffer keep CodeMirror's stock mouse behaviour.
 */
export function clickToDefinitionExtension(): Extension {
  return [linkField, clickToDefinitionPlugin, linkTheme]
}
