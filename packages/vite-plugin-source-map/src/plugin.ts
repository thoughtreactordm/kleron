import type { Plugin } from 'vite'
import MagicString from 'magic-string'
import picomatch from 'picomatch'
import type { SourceMapAdapter, InjectionSite } from './adapter'

/**
 * MUST equal `PREVIEW_SOURCE_BINDING_VERSION` in `src/shared/preview/types.ts`: on a mismatch
 * `src/main/preview/source-binding.ts` treats every attribute as unbindable. Copied rather than
 * imported so this vendored package has no imports from the app.
 */
const BUILDER_SOURCE_BINDING_VERSION = 1

export interface SourceMapPluginOptions {
  /** One or more framework adapters. Consulted in order; all matching run (composable). */
  adapters: SourceMapAdapter[]
  /**
   * Workspace packages to include even though they live under node_modules.
   * Glob patterns matched via picomatch against the absolute id.
   * Default: [] (everything under node_modules is skipped).
   */
  includePackages?: string[]
  attrName?: string
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

export function isExcluded(
  cleanId: string,
  includePackagesMatcher: picomatch.Matcher | null
): boolean {
  const normalized = cleanId.replace(/\\/g, '/')
  if (!normalized.includes('node_modules')) return false

  // Under node_modules — excluded unless matched by includePackages
  if (includePackagesMatcher && includePackagesMatcher(normalized)) return false
  return true
}

export function kleronSourceMapPlugin(opts: SourceMapPluginOptions): Plugin {
  const attrName = opts.attrName ?? 'data-kleron-source'
  const includePackages = opts.includePackages ?? []

  const includePackagesMatcher = includePackages.length > 0 ? picomatch(includePackages) : null

  let rootDir = process.cwd()

  return {
    name: 'kleron:source-map',
    enforce: 'pre',
    apply: 'serve',
    configResolved(config) {
      rootDir = config.root
    },
    transform(code, id) {
      const cleanId = id.split('?')[0]
      if (isExcluded(cleanId, includePackagesMatcher)) return null

      const sites: InjectionSite[] = []
      for (const adapter of opts.adapters) {
        if (!adapter.test(cleanId)) continue
        const adapterSites = adapter.collectInjectionSites(code, {
          absId: cleanId,
          relPath: cleanId,
          rootDir
        })
        if (adapterSites) sites.push(...adapterSites)
      }
      if (sites.length === 0) return null

      // Forward slashes keep the renderer parser, which splits on the last two colons, identical
      // on Windows and POSIX; a drive colon such as `C:` survives because the parser peels the
      // version first and segments right to left.
      const absPath = cleanId.replace(/\\/g, '/')
      const s = new MagicString(code)
      for (const site of sites) {
        // Format: `<version>:<absPath>:<line>:<column>` — MUST match the
        // renderer parser in src/main/builder/source-binding.ts. Mismatched
        // versions surface every element as unbindable.
        const value = `${BUILDER_SOURCE_BINDING_VERSION}:${absPath}:${site.line}:${site.column}`
        s.appendLeft(site.offset, ` ${attrName}="${escapeAttr(value)}"`)
      }
      return {
        code: s.toString(),
        map: s.generateMap({ hires: 'boundary', source: cleanId })
      }
    }
  }
}
