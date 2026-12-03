// =============================================================================
// Spec section chips in the Wiki's source editor (spec-spec-to-ship K32).
// =============================================================================
// The host component works out which lines carry a cited anchor and pushes them
// in with `setSpecChips`; each becomes a widget at the end of its line. The
// widget's DOM is an empty span the host renders a Vue chip into, so the chip
// itself is the same component the reading view uses.
// =============================================================================

import {
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Extension,
  type Text
} from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'

/** One chip: the 1-based document line it ends, and what it shows. */
export interface SpecChipSpot {
  line: number
  /** Which group the host renders into this spot. */
  key: string
  /** Changes whenever the chip's content does, so the widget is redrawn. */
  sig: string
}

/** Renders chips into (and out of) the widget hosts. */
export interface SpecChipRenderer {
  mount: (host: HTMLElement, key: string) => void
  unmount: (host: HTMLElement) => void
}

/** Replace every chip in the editor. */
export const setSpecChips = StateEffect.define<SpecChipSpot[]>()

class SpecChipWidget extends WidgetType {
  constructor(
    readonly spot: SpecChipSpot,
    readonly renderer: SpecChipRenderer
  ) {
    super()
  }

  eq(other: SpecChipWidget): boolean {
    return other.spot.key === this.spot.key && other.spot.sig === this.spot.sig
  }

  toDOM(): HTMLElement {
    const host = document.createElement('span')
    // Sans, like the reader's chip, rather than the editor's monospace.
    host.className = 'ms-2 inline-flex align-middle font-sans'
    this.renderer.mount(host, this.spot.key)
    return host
  }

  destroy(dom: HTMLElement): void {
    this.renderer.unmount(dom)
  }

  /** The chip handles its own clicks; the editor must not move the caret. */
  ignoreEvent(): boolean {
    return true
  }
}

function build(doc: Text, spots: SpecChipSpot[], renderer: SpecChipRenderer): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  for (const spot of [...spots].sort((a, b) => a.line - b.line)) {
    if (spot.line < 1 || spot.line > doc.lines) continue
    const end = doc.line(spot.line).to
    builder.add(
      end,
      end,
      Decoration.widget({ widget: new SpecChipWidget(spot, renderer), side: 1 })
    )
  }
  return builder.finish()
}

/** The chip field. Edits map the chips along until the host pushes new ones. */
export function specChips(renderer: SpecChipRenderer): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      for (const effect of tr.effects) {
        if (effect.is(setSpecChips)) return build(tr.state.doc, effect.value, renderer)
      }
      return deco.map(tr.changes)
    },
    provide: (field) => EditorView.decorations.from(field)
  })
}
