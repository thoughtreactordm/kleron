import { openInspector } from '@renderer/composables/useInspectorPanel'
import { fuzzyScore } from '@renderer/utils/fuzzyScore'
import type { ModelType } from '@shared/projectModel'
import type { AsyncPaletteMode, PaletteContext, PaletteGroup, PaletteItem } from './types'

/** "Inspect Type…" (WS3-16): the project model's types; picking one opens its inspector. */
export function useInspectorMode(ctx: PaletteContext): AsyncPaletteMode {
  function open(type: ModelType): void {
    ctx.close({ handOffFocus: true })
    if (ctx.isPopout) {
      // A pop-out has no dock: main opens a blank inspector, and the type is picked there.
      ctx.dispatchToMain({ kind: 'command', commandId: 'inspector:open' })
      return
    }
    openInspector({ typeId: type.id, view: 'table', typeLabel: type.label })
  }

  function item(type: ModelType): PaletteItem {
    const kind = type.source.kind === 'builtin' ? 'built-in' : type.source.kind
    return {
      id: `inspect-${type.id}`,
      label: type.label,
      suffix: type.writable ? kind : `${kind} · read-only`,
      icon: type.writable ? 'i-lucide-table' : 'i-lucide-lock',
      onSelect: () => open(type)
    }
  }

  async function search(query: string): Promise<PaletteGroup[]> {
    const state = await window.api.modelState()
    const types = state.types
    const matched = query
      ? types
          .map((t) => ({ t, score: Math.max(fuzzyScore(query, t.label), fuzzyScore(query, t.id)) }))
          .filter(({ score }) => score > 0)
          .sort((a, b) => b.score - a.score)
          .map(({ t }) => t)
      : types
    if (!matched.length) return []
    return [{ id: 'inspector-types', label: 'Types', ignoreFilter: true, items: matched.map(item) }]
  }

  return { search }
}
