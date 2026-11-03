import { resolve } from 'path'
import type { Plugin } from 'vite'

/**
 * Redirect `codemirror-json-schema`'s internal `../utils/markdown` import to
 * Kleron's highlighter-free shim (WS16-27). See
 * `src/renderer/src/codemirror/jsonSchemaMarkdown.ts` for why.
 *
 * The redirect is scoped to importers inside the package. A plain
 * `resolve.alias` on `../utils/markdown` would also catch the app's own
 * `src/renderer/src/utils/markdown.ts`.
 *
 * Shared by the renderer build (`electron.vite.config.ts`) and the unit tests
 * (`vitest.config.ts`), so the specs exercise the same module the app ships.
 */
export function jsonSchemaMarkdownShim(): Plugin {
  const shim = resolve(__dirname, '../src/renderer/src/codemirror/jsonSchemaMarkdown.ts')
  return {
    name: 'kleron:json-schema-markdown-shim',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !/[\\/]codemirror-json-schema[\\/]/.test(importer)) return null
      if (!/^\.\.\/utils\/markdown(\.js)?$/.test(source)) return null
      return shim
    }
  }
}
