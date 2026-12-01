import { resolve } from 'path'
import type { Plugin } from 'vite'

const SHIM = resolve(__dirname, '../src/renderer/src/codemirror/jsonSchemaMarkdown.ts')

function redirect(source: string, importer: string | undefined): string | null {
  if (!importer || !/[\\/]codemirror-json-schema[\\/]/.test(importer)) return null
  if (!/^\.\.\/utils\/markdown(\.js)?$/.test(source)) return null
  return SHIM
}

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
  return { name: 'kleron:json-schema-markdown-shim', enforce: 'pre', resolveId: redirect }
}

/**
 * The same redirect for the dev server's dependency pre-bundle. Rolldown bundles
 * `codemirror-json-schema` into `node_modules/.vite/deps` without running Vite
 * plugins, so without this the upstream module ships in dev and its import-time
 * highlighter rejects ("`engine` option is required"). Goes in
 * `optimizeDeps.rolldownOptions.plugins`.
 */
export function jsonSchemaMarkdownShimDeps(): { name: string; resolveId: typeof redirect } {
  return { name: 'kleron:json-schema-markdown-shim-deps', resolveId: redirect }
}
