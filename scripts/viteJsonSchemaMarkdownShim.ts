import { resolve } from 'path'
import type { Plugin } from 'vite'

const SHIM = resolve(__dirname, '../src/renderer/src/codemirror/jsonSchemaMarkdown.ts')

function redirect(source: string, importer: string | undefined): string | null {
  if (!importer || !/[\\/]codemirror-json-schema[\\/]/.test(importer)) return null
  if (!/^\.\.\/utils\/markdown(\.js)?$/.test(source)) return null
  return SHIM
}

/**
 * Redirects codemirror-json-schema's internal ../utils/markdown import to the highlighter-free
 * shim. The redirect is scoped to importers inside that package: a plain resolve.alias would also
 * catch the app's own src/renderer/src/utils/markdown.ts.
 */
export function jsonSchemaMarkdownShim(): Plugin {
  return { name: 'kleron:json-schema-markdown-shim', enforce: 'pre', resolveId: redirect }
}

/**
 * Rolldown pre-bundles codemirror-json-schema into node_modules/.vite/deps without running Vite
 * plugins, so without this its import-time highlighter rejects ("engine option is required"). Goes
 * in optimizeDeps.rolldownOptions.plugins.
 */
export function jsonSchemaMarkdownShimDeps(): { name: string; resolveId: typeof redirect } {
  return { name: 'kleron:json-schema-markdown-shim-deps', resolveId: redirect }
}
