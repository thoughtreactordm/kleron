import {
  parse,
  NodeTypes,
  ElementTypes,
  type ElementNode,
  type TemplateChildNode
} from '@vue/compiler-dom'
import type { SourceMapAdapter, InjectionSite } from '../adapter'

export function vueAdapter(): SourceMapAdapter {
  return {
    name: 'vue',
    test: (cleanId) => cleanId.endsWith('.vue'),
    collectInjectionSites(code) {
      let ast: ReturnType<typeof parse>
      try {
        ast = parse(code, {})
      } catch {
        return null
      }

      const template = ast.children.find(
        (c): c is ElementNode => c.type === NodeTypes.ELEMENT && c.tag === 'template'
      )
      if (!template) return null

      const sites: InjectionSite[] = []

      const visit = (node: TemplateChildNode): void => {
        if (node.type !== NodeTypes.ELEMENT) return
        const el = node as ElementNode

        // Native HTML only — skip COMPONENT, SLOT, TEMPLATE.
        // Components are reached via the V3 ancestor walk-up pattern;
        // slot/template are virtual and don't render to DOM.
        if (el.tagType === ElementTypes.ELEMENT) {
          // Inject at the END of the attribute list, not the beginning.
          // Preserves original prop order and avoids edge cases with
          // reka-ui's Presence child validator.
          const offset =
            el.props.length > 0
              ? Math.max(...el.props.map((p) => p.loc.end.offset))
              : el.loc.start.offset + 1 + el.tag.length

          sites.push({
            offset,
            line: el.loc.start.line,
            column: el.loc.start.column
          })
        }

        // Recurse into children regardless of whether we tagged this node
        for (const child of el.children) visit(child)
      }

      for (const child of template.children) visit(child)
      return sites.length > 0 ? sites : null
    }
  }
}
