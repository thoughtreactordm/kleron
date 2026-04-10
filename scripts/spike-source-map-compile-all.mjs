// Run the vendored plugin's Vue adapter transform + Vue's SFC compile against
// EVERY .vue file in the renderer. Report any file where compilation fails.
//
// This script is the legacy CLI version of the compile-passthrough test.
// The canonical regression bar is now:
//   npx vitest run --config packages/vite-plugin-source-map/vitest.config.ts test/compile-passthrough.test.ts
//
// Usage: npx tsx scripts/spike-source-map-compile-all.mjs

import { readFileSync, readdirSync, statSync } from 'fs'
import { resolve, join, relative } from 'path'
import { parse as sfcParse, compileTemplate, compileScript } from '@vue/compiler-sfc'
import MagicString from 'magic-string'
import { vueAdapter } from '@allurbase/vite-plugin-source-map'

const ROOT = resolve('src/renderer/src')

function transformWithAdapter(code, relPath) {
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

function findVueFiles(dir, out = []) {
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

const files = findVueFiles(ROOT)
console.log(`Testing ${files.length} .vue files...`)
console.log()

let failures = 0
for (const full of files) {
  const rel = relative(process.cwd(), full).replace(/\\/g, '/')
  const code = readFileSync(full, 'utf-8')
  const transformed = transformWithAdapter(code, rel)

  try {
    const { descriptor, errors: parseErrors } = sfcParse(transformed, { filename: rel })
    if (parseErrors.length > 0) {
      console.log(`✗ ${rel} — SFC PARSE`)
      for (const e of parseErrors) console.log(`    ${e.message}`)
      failures++
      continue
    }
    if (descriptor.template) {
      const tr = compileTemplate({
        source: descriptor.template.content,
        filename: rel,
        id: 'spike-test',
        compilerOptions: {}
      })
      if (tr.errors.length > 0) {
        console.log(`✗ ${rel} — TEMPLATE`)
        for (const e of tr.errors) console.log(`    ${typeof e === 'string' ? e : e.message}`)
        failures++
        continue
      }
    }
    if (descriptor.scriptSetup || descriptor.script) {
      try {
        compileScript(descriptor, { id: 'spike-test' })
      } catch (e) {
        console.log(`✗ ${rel} — SCRIPT`)
        console.log(`    ${e.message || e}`)
        failures++
        continue
      }
    }
    console.log(`✓ ${rel}`)
  } catch (e) {
    console.log(`✗ ${rel} — THREW`)
    console.log(`    ${e.message || e}`)
    failures++
  }
}

console.log()
console.log(`${files.length - failures}/${files.length} passed, ${failures} failed`)
if (failures > 0) process.exit(1)
