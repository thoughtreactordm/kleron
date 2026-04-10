/**
 * Compile-passthrough regression test.
 *
 * Runs every .vue file in allurbase's renderer through the vendored plugin's
 * Vue adapter + magic-string transform, then feeds the result into Vue's own
 * @vue/compiler-sfc pipeline. If Vue's compiler rejects our output, the plugin
 * is broken.
 *
 * This is the regression bar from Spike 2 (originally 28/28). The file count
 * may grow as the project evolves — the assertion is "all files pass", not a
 * fixed number.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import MagicString from 'magic-string'
import { parse as sfcParse, compileTemplate, compileScript } from '@vue/compiler-sfc'
import { vueAdapter } from '../src/adapters/vue'

const RENDERER_ROOT = resolve(__dirname, '../../../src/renderer/src')

function findVueFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (name === 'node_modules' || name.startsWith('.')) continue
      findVueFiles(full, out)
    } else if (name.endsWith('.vue')) {
      out.push(full)
    }
  }
  return out
}

function transformWithAdapter(code: string, relPath: string): string {
  const adapter = vueAdapter()
  const sites = adapter.collectInjectionSites(code, {
    absId: relPath,
    relPath,
    rootDir: '.'
  })
  if (!sites || sites.length === 0) return code

  const s = new MagicString(code)
  for (const site of sites) {
    const value = `${relPath}:${site.line}:${site.column}`
    s.appendLeft(site.offset, ` data-allurbase-source="${value}"`)
  }
  return s.toString()
}

const vueFiles = findVueFiles(RENDERER_ROOT)

describe('compile-passthrough — all .vue files survive transform + SFC compile', () => {
  it(`found .vue files to test (currently ${vueFiles.length})`, () => {
    expect(vueFiles.length).toBeGreaterThan(0)
  })

  for (const fullPath of vueFiles) {
    const rel = relative(resolve(__dirname, '../../..'), fullPath).replace(/\\/g, '/')

    it(`${rel}`, () => {
      const code = readFileSync(fullPath, 'utf-8')
      const transformed = transformWithAdapter(code, rel)

      // Step 1: SFC parse
      const { descriptor, errors: parseErrors } = sfcParse(transformed, { filename: rel })
      expect(parseErrors, `SFC parse errors in ${rel}`).toHaveLength(0)

      // Step 2: Template compile
      if (descriptor.template) {
        const templateResult = compileTemplate({
          source: descriptor.template.content,
          filename: rel,
          id: 'compile-passthrough-test',
          compilerOptions: {}
        })
        expect(
          templateResult.errors.map((e) => (typeof e === 'string' ? e : e.message)),
          `Template compile errors in ${rel}`
        ).toHaveLength(0)
      }

      // Step 3: Script compile
      if (descriptor.scriptSetup || descriptor.script) {
        expect(() => compileScript(descriptor, { id: 'compile-passthrough-test' })).not.toThrow()
      }
    })
  }
})
