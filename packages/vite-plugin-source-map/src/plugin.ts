import type { Plugin } from 'vite'
import MagicString from 'magic-string'
import { relative } from 'path'
import picomatch from 'picomatch'
import type { SourceMapAdapter, InjectionSite } from './adapter'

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
          relPath: relative(rootDir, cleanId).replace(/\\/g, '/'),
          rootDir
        })
        if (adapterSites) sites.push(...adapterSites)
      }
      if (sites.length === 0) return null

      const relPath = relative(rootDir, cleanId).replace(/\\/g, '/')
      const s = new MagicString(code)
      for (const site of sites) {
        const value = `${relPath}:${site.line}:${site.column}`
        s.appendLeft(site.offset, ` ${attrName}="${escapeAttr(value)}"`)
      }
      return {
        code: s.toString(),
        map: s.generateMap({ hires: 'boundary', source: cleanId })
      }
    }
  }
}
