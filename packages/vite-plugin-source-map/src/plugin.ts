import type { Plugin } from 'vite'
import MagicString from 'magic-string'
import picomatch from 'picomatch'
import type { SourceMapAdapter, InjectionSite } from './adapter'

/**
 * Source-binding format version. Bumped in lockstep with the renderer-side
 * parser in `src/main/builder/source-binding.ts` — see
 * `BUILDER_SOURCE_BINDING_VERSION` in `src/shared/builder/types.ts`. The two
 * MUST stay equal; mismatched versions cause the parser to treat every
 * attribute as unbindable.
 *
 * Hand-inlined here rather than imported so the plugin package stays
 * standalone (it's a vendored `@allurbase/*` package with no imports from
 * the Electron app tree).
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
  /**
   * Override the attribute name. Default: 'data-allurbase-source'.
   */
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
  // Normalize to forward slashes for consistent matching
  const normalized = cleanId.replace(/\\/g, '/')
  if (!normalized.includes('node_modules')) return false

  // Under node_modules — excluded unless matched by includePackages
  if (includePackagesMatcher && includePackagesMatcher(normalized)) return false
  return true
}

export function allurbaseSourceMapPlugin(opts: SourceMapPluginOptions): Plugin {
  const attrName = opts.attrName ?? 'data-allurbase-source'
  const includePackages = opts.includePackages ?? []

  // Pre-compile picomatch matcher if patterns are provided
  const includePackagesMatcher = includePackages.length > 0 ? picomatch(includePackages) : null

  let rootDir = process.cwd()

  return {
    name: 'allurbase:source-map',
    enforce: 'pre',
    apply: 'serve',
    configResolved(config) {
      rootDir = config.root
    },
    transform(code, id) {
      const cleanId = id.split('?')[0]
      if (isExcluded(cleanId, includePackagesMatcher)) return null

      // Composable dispatch: all matching adapters run, sites are merged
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

      // Normalise the absolute id to forward slashes so the renderer parser
      // (which splits on the LAST two `:`s for line/col) behaves the same
      // on Windows and POSIX. Windows drive letters (`C:\foo\bar.vue`) still
      // carry a colon in the drive segment; the parser peels version first
      // and segments right-to-left, so `C:` survives intact.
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
