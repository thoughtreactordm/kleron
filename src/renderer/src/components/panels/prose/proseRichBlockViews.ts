/**
 * The Prose panel's node views for the rich blocks (WS27-17). The markdown side
 * lives in `proseRichBlocks`, which the fidelity guard runs headlessly; this
 * layer only changes how the blocks look and edit in the panel.
 *
 * Mermaid fences stay ordinary code blocks: a widget under each one previews
 * the diagram, so the source remains the thing you edit.
 */
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import { Extension } from '@tiptap/core'
import type { AnyExtension, Extensions } from '@tiptap/core'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Callout, MathBlock, MathInline } from '@renderer/utils/proseRichBlocks'
import { renderMermaid } from '@renderer/utils/mermaid'
import { sanitizeArtifactSvg } from '@renderer/utils/artifactSvg'
import { isLightColorMode } from '@renderer/codemirror/theme/selection'
import ProseCalloutView from './ProseCalloutView.vue'
import ProseMathView from './ProseMathView.vue'

// ── Mermaid preview ─────────────────────────────────────────────────────────

/** Rendered SVG (or the parse error) by theme + source, shared by every tab. */
const diagrams = new Map<string, Promise<{ markup: string } | { error: string }>>()
const MAX_DIAGRAMS = 50

function diagram(key: string, source: string): Promise<{ markup: string } | { error: string }> {
  let result = diagrams.get(key)
  if (!result) {
    result = renderMermaid(source, 'prose-mermaid')
      .then((svg) => ({ markup: sanitizeArtifactSvg(svg).markup }))
      .catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }))
    if (diagrams.size >= MAX_DIAGRAMS) diagrams.delete(diagrams.keys().next().value!)
    diagrams.set(key, result)
  }
  return result
}

function previewWidget(key: string, source: string): HTMLElement {
  const el = document.createElement('div')
  el.contentEditable = 'false'
  el.className =
    'prose-mermaid -mt-1 mb-2.5 flex justify-center overflow-x-auto rounded-b-md border border-t-0 border-default p-3'
  el.textContent = 'Rendering diagram…'
  el.classList.add('text-sm', 'text-dimmed')
  void diagram(key, source).then((result) => {
    el.classList.remove('text-sm', 'text-dimmed')
    if ('markup' in result) {
      // Sanitized by the same profile the svg artifact uses.
      el.innerHTML = result.markup
    } else {
      el.textContent = `Diagram error: ${result.error}`
      el.classList.add('text-sm', 'text-error', 'justify-start')
    }
  })
  return el
}

function mermaidDecorations(doc: PmNode): DecorationSet {
  const theme = isLightColorMode() ? 'light' : 'dark'
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'codeBlock') return !node.isTextblock
    if (node.attrs.language !== 'mermaid' || !node.textContent.trim()) return false
    const source = node.textContent.trim()
    const key = `${theme}\0${source}`
    // The key lets ProseMirror keep the rendered widget while other text changes.
    decorations.push(
      Decoration.widget(pos + node.nodeSize, () => previewWidget(key, source), {
        key,
        side: -1,
        ignoreSelection: true
      })
    )
    return false
  })
  return DecorationSet.create(doc, decorations)
}

const mermaidKey = new PluginKey<DecorationSet>('proseMermaid')

export const MermaidPreview = Extension.create({
  name: 'proseMermaidPreview',

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: mermaidKey,
        state: {
          init: (_, state) => mermaidDecorations(state.doc),
          apply: (tr, set) => (tr.docChanged ? mermaidDecorations(tr.doc) : set)
        },
        props: {
          decorations: (state) => mermaidKey.getState(state)
        }
      })
    ]
  }
})

// ── Node views ──────────────────────────────────────────────────────────────

const VIEWS: AnyExtension[] = [
  Callout.extend({ addNodeView: () => VueNodeViewRenderer(ProseCalloutView) }),
  MathInline.extend({ addNodeView: () => VueNodeViewRenderer(ProseMathView) }),
  MathBlock.extend({ addNodeView: () => VueNodeViewRenderer(ProseMathView) }),
  MermaidPreview
]

/** `extensions` with each rich block swapped for its panel view, plus the mermaid preview. */
export function withRichBlockViews(extensions: Extensions): Extensions {
  const viewed = new Set(VIEWS.map((v) => v.name))
  return [...extensions.filter((e) => !viewed.has(e.name)), ...VIEWS]
}
