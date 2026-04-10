// Compile a single transformed Vue file through @vue/compiler-sfc to see if
// Vue's own compiler produces errors when given our plugin's output.
//
// Updated to use the vendored @allurbase/vite-plugin-source-map adapter.
//
// Usage: npx tsx scripts/spike-source-map-compile.mjs [path-to-vue-file]

import { readFileSync } from 'fs'
import { resolve } from 'path'
import { parse as sfcParse, compileTemplate, compileScript } from '@vue/compiler-sfc'
import MagicString from 'magic-string'
import { vueAdapter } from '@allurbase/vite-plugin-source-map'

const target = process.argv[2] || 'src/renderer/src/views/Chat.vue'
const fullPath = resolve(target)
const code = readFileSync(fullPath, 'utf-8')

// === Apply vendored plugin's Vue adapter transform ===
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

const transformedSource = transformWithAdapter(code, target)

// === Try to compile the transformed source through Vue's actual SFC pipeline ===
console.log(`Compiling transformed ${target}...`)
console.log('---')

try {
  const { descriptor, errors: parseErrors } = sfcParse(transformedSource, {
    filename: target
  })
  if (parseErrors.length > 0) {
    console.log('SFC PARSE ERRORS:')
    for (const e of parseErrors) console.log('  ', e.message)
  } else {
    console.log('SFC parse: OK')
  }

  if (descriptor.template) {
    const templateResult = compileTemplate({
      source: descriptor.template.content,
      filename: target,
      id: 'spike-test',
      compilerOptions: {}
    })
    if (templateResult.errors.length > 0) {
      console.log('TEMPLATE COMPILE ERRORS:')
      for (const e of templateResult.errors) {
        console.log('  ', typeof e === 'string' ? e : e.message)
      }
    } else {
      console.log('Template compile: OK')
      console.log(`Render code length: ${templateResult.code.length} chars`)
      console.log('--- Render function (first 1500 chars) ---')
      console.log(templateResult.code.slice(0, 1500))
      console.log('---')
    }
  }

  if (descriptor.scriptSetup || descriptor.script) {
    const scriptResult = compileScript(descriptor, { id: 'spike-test' })
    console.log('Script compile: OK')
    console.log(
      `Script bindings:`,
      scriptResult.bindings ? Object.keys(scriptResult.bindings).length : 0,
      'symbols'
    )
  }
} catch (e) {
  console.log('THREW:')
  console.log(e.stack || e.message || e)
}
