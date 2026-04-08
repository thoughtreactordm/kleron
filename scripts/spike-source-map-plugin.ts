// =============================================================================
// Builder Mode — Spike 2 (Source-mapping plugin)
// =============================================================================
// Goal: prove the load-bearing wall of Phase X V2 — that a Vite/Rollup transform
// stage plugin can reliably inject `data-allurbase-source` attributes onto every
// rendered DOM node in a real Vue project, including:
//   - plain elements
//   - conditional renders (v-if / v-show)
//   - v-for outputs
//   - slot content
//   - component boundaries (Vue components fall through to root element)
//   - <template> virtual tags (skipped — they don't render to DOM)
//
// Approach:
//   1. Hook Vite's transform() with enforce: 'pre' so we run before @vitejs/plugin-vue
//   2. Parse the entire SFC source via @vue/compiler-dom
//   3. Locate the top-level <template> block; walk its children
//   4. For each ELEMENT node, compute the offset right after the opening tag name
//   5. Inject ` data-allurbase-source="<relpath>:<line>:<col>"`
//   6. Apply edits in reverse offset order (no magic-string needed for the spike)
//   7. Return the modified source for Vue's plugin to compile normally
//
// Throwaway. Production V2 will:
//   - Use magic-string + sourcemap passthrough
//   - Have a framework-agnostic adapter contract (this is the Vue adapter)
//   - Handle <script setup> hot reload + sourcemap chaining cleanly
//   - Skip third-party files / node_modules paths
//
// See `.planning/charter` §V2 / §6.4 for the broader stance.
// =============================================================================

import type { Plugin } from 'vite'
import {
  parse,
  NodeTypes,
  ElementTypes,
  type ElementNode,
  type TemplateChildNode
} from '@vue/compiler-dom'
import { relative } from 'path'

interface SpikeOptions {
  rootDir: string
}

export function spikeSourceMapPlugin(opts: SpikeOptions): Plugin {
  let totalFiles = 0
  let totalElements = 0

  return {
    name: 'allurbase:spike-source-map',
    enforce: 'pre',
    transform(code: string, id: string) {
      // Strip query strings (Vite appends ?vue&type=template etc.)
      const cleanId = id.split('?')[0]
      if (!cleanId.endsWith('.vue')) return null
      // Skip third-party files
      if (cleanId.includes('node_modules')) return null

      let ast: ReturnType<typeof parse>
      try {
        ast = parse(code, {})
      } catch {
        return null
      }

      // Locate the top-level <template> element. compiler-dom treats SFC blocks
      // as plain elements, so the AST root contains <template>, <script>, <style>
      // as siblings.
      const templateNode = ast.children.find(
        (c): c is ElementNode =>
          c.type === NodeTypes.ELEMENT && c.tag === 'template'
      )
      if (!templateNode) return null

      const relativePath = relative(opts.rootDir, cleanId).replace(/\\/g, '/')
      const edits: Array<{ offset: number; insert: string }> = []

      function visit(node: TemplateChildNode): void {
        if (node.type !== NodeTypes.ELEMENT) return
        const el = node

        // Only tag NATIVE HTML elements. We deliberately do NOT tag:
        //   - COMPONENT (Vue components like <UButton>) — Vue's non-prop attribute
        //     fallthrough would push the data attr down to the component's
        //     rendered root, which can collide with reka-ui's <Presence>
        //     child validator. Components are reached via the ancestor walk-up
        //     pattern in V3's selection store.
        //   - SLOT (<slot>) — virtual placeholder, doesn't render to DOM.
        //   - TEMPLATE (<template>) — virtual control-flow scaffolding for
        //     v-if/v-else/v-for, doesn't render to DOM.
        // Their children DO render and get their own injection when we recurse.
        if (el.tagType === ElementTypes.ELEMENT) {
          // Inject AFTER the last existing attribute, not before the first.
          // Why: Vue's template compiler walks el.props in source order for
          // v-if/v-else-if/v-else chain detection and other directive transforms.
          // Injecting at the start shifts every original prop index by 1, which
          // in theory shouldn't matter but in practice triggers edge cases that
          // break consumer-site usages of reka-ui's Presence-wrapped components.
          // Injecting at the end leaves all original props at their original
          // positions and is the safe default.
          let insertOffset: number
          if (el.props.length > 0) {
            // Find the end offset of the LAST attribute, regardless of source order.
            insertOffset = Math.max(...el.props.map((p) => p.loc.end.offset))
          } else {
            // No existing attributes — inject right after the tag name.
            insertOffset = el.loc.start.offset + 1 + el.tag.length
          }
          const sourceLoc = `${relativePath}:${el.loc.start.line}:${el.loc.start.column}`
          edits.push({
            offset: insertOffset,
            insert: ` data-allurbase-source="${sourceLoc}"`
          })
        }

        // Recurse into children regardless of whether we tagged this node.
        for (const child of el.children) {
          visit(child)
        }
      }

      for (const child of templateNode.children) {
        visit(child)
      }

      if (edits.length === 0) return null

      // Apply in reverse offset order so earlier positions stay valid
      edits.sort((a, b) => b.offset - a.offset)
      let result = code
      for (const edit of edits) {
        result =
          result.slice(0, edit.offset) + edit.insert + result.slice(edit.offset)
      }

      totalFiles++
      totalElements += edits.length
      // eslint-disable-next-line no-console
      console.log(
        `[spike-source-map] ${relativePath}: tagged ${edits.length} elements (running total: ${totalFiles} files, ${totalElements} elements)`
      )

      // Return null sourcemap for the spike — production V2 will pass through
      // or regenerate via magic-string.
      return { code: result, map: null }
    }
  }
}
