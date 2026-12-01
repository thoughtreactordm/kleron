import { writeFileSync } from 'fs'
import { resolve } from 'path'
import type { Plugin } from 'vite'

/**
 * Packages that must stay out of the boot path (spec-codebase-hardening C1):
 * the Hub paints before any editor, terminal or maths surface opens.
 */
const WATCHED = ['@xterm/', '@codemirror/', 'katex', '@iconify-json/', 'shiki', 'mermaid']

interface ChunkInfo {
  fileName: string
  bytes: number
  imports: string[]
  dynamicImports: string[]
  packages: Record<string, number>
}

/** `…/node_modules/@scope/name/…` → `@scope/name`; app source → null. */
function packageOf(id: string): string | null {
  const at = id.lastIndexOf('node_modules/')
  if (at === -1) return null
  const parts = id.slice(at + 'node_modules/'.length).split('/')
  return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
}

/**
 * Opt-in bundle analysis for the renderer (`KLERON_BUNDLE_REPORT=1 npx
 * electron-vite build`). Writes `out/renderer-bundle-report.json` and prints
 * the boot closure: the entry chunk plus `App.vue`'s chunk (main.ts imports it
 * dynamically but at once), each followed through its static imports. That
 * closure is what loads before the Hub paints.
 */
export function bundleReport(): Plugin {
  return {
    name: 'kleron-bundle-report',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks = new Map<string, ChunkInfo>()
      let entry: string | null = null
      let app: string | null = null
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue
        const packages: Record<string, number> = {}
        for (const [id, mod] of Object.entries(out.modules)) {
          const pkg = packageOf(id) ?? '(app)'
          packages[pkg] = (packages[pkg] ?? 0) + mod.renderedLength
        }
        chunks.set(out.fileName, {
          fileName: out.fileName,
          bytes: Buffer.byteLength(out.code),
          imports: out.imports,
          dynamicImports: out.dynamicImports,
          packages
        })
        if (out.isEntry) entry = out.fileName
        if (out.facadeModuleId?.endsWith('/App.vue')) app = out.fileName
      }

      const boot = new Set<string>()
      const visit = (name: string | null): void => {
        if (!name || boot.has(name)) return
        boot.add(name)
        for (const dep of chunks.get(name)?.imports ?? []) visit(dep)
      }
      visit(entry)
      visit(app)

      const bootPackages: Record<string, number> = {}
      let bootBytes = 0
      for (const name of boot) {
        const chunk = chunks.get(name)!
        bootBytes += chunk.bytes
        for (const [pkg, n] of Object.entries(chunk.packages)) {
          bootPackages[pkg] = (bootPackages[pkg] ?? 0) + n
        }
      }
      const watched = Object.fromEntries(
        Object.entries(bootPackages).filter(([pkg]) => WATCHED.some((w) => pkg.startsWith(w)))
      )
      const top = Object.entries(bootPackages)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)

      // Why each watched package is in the boot path: the shortest static
      // import chain from the entry (or App.vue) to its first module.
      const bootModules = new Set<string>()
      for (const name of boot) {
        const out = bundle[name]
        if (out?.type === 'chunk') for (const id of Object.keys(out.modules)) bootModules.add(id)
      }
      const roots = [entry, app]
        .map((n) =>
          n && bundle[n]?.type === 'chunk'
            ? (bundle[n] as { facadeModuleId: string | null }).facadeModuleId
            : null
        )
        .filter((id): id is string => !!id)
      const parent = new Map<string, string | null>(roots.map((r) => [r, null]))
      const queue = [...roots]
      while (queue.length) {
        const id = queue.shift()!
        for (const dep of this.getModuleInfo(id)?.importedIds ?? []) {
          if (parent.has(dep) || !bootModules.has(dep)) continue
          parent.set(dep, id)
          queue.push(dep)
        }
      }
      const short = (id: string): string =>
        id.includes('node_modules/') ? packageOf(id)! : id.replace(resolve('.') + '/', '')
      const why: Record<string, string[]> = {}
      for (const id of parent.keys()) {
        const pkg = packageOf(id)
        if (!pkg || !WATCHED.some((w) => pkg.startsWith(w)) || why[pkg]) continue
        const chain: string[] = []
        for (let at: string | null = id; at; at = parent.get(at) ?? null) chain.unshift(short(at))
        why[pkg] = chain.filter((c, i) => i === 0 || c !== chain[i - 1])
      }

      const report = {
        bootChunks: [...boot],
        bootBytes,
        watchedInBoot: watched,
        whyInBoot: why,
        topBootPackages: Object.fromEntries(top),
        chunks: [...chunks.values()].sort((a, b) => b.bytes - a.bytes)
      }
      const file = resolve('out/renderer-bundle-report.json')
      writeFileSync(file, JSON.stringify(report, null, 2))
      const kb = (n: number): string => `${(n / 1024).toFixed(0)} kB`
      console.log(`\n[bundle-report] boot closure: ${boot.size} chunks, ${kb(bootBytes)}`)
      console.log(`[bundle-report] watched packages in boot: ${JSON.stringify(watched)}`)
      for (const [pkg, chain] of Object.entries(why)) console.log(`  ${pkg}: ${chain.join(' → ')}`)
      for (const [pkg, n] of top) console.log(`  ${kb(n).padStart(9)}  ${pkg}`)
      console.log(`[bundle-report] full report: ${file}\n`)
    }
  }
}
