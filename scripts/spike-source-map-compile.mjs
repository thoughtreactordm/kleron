// Compile a transformed Vue file through @vue/compiler-sfc to see if Vue's
// own compiler produces errors when given our plugin's output. This isolates
// "is the issue our string modification" from "is the issue HMR/runtime".
//
// Usage: node scripts/spike-source-map-compile.mjs <path-to-vue-file>

import { readFileSync } from 'fs'
import { resolve } from 'path'
import { parse as sfcParse, compileTemplate, compileScript } from '@vue/compiler-sfc'
import { parse, NodeTypes, ElementTypes } from '@vue/compiler-dom'

const target = process.argv[2] || 'src/renderer/src/views/Chat.vue'
const fullPath = resolve(target)
const code = readFileSync(fullPath, 'utf-8')

// === Apply our plugin's transform ===
function transform(code, target) {
  const ast = parse(code, {})
  const templateNode = ast.children.find(
    (c) => c.type === NodeTypes.ELEMENT && c.tag === 'template'
  )
  if (!templateNode) return code

  const edits = []
  function visit(node) {
    if (node.type !== NodeTypes.ELEMENT) return
    if (node.tagType === ElementTypes.ELEMENT) {
      let insertOffset
      if (node.props.length > 0) {
        insertOffset = Math.max(...node.props.map((p) => p.loc.end.offset))
      } else {
        insertOffset = node.loc.start.offset + 1 + node.tag.length
      }
      const sourceLoc = `${target}:${node.loc.start.line}:${node.loc.start.column}`
      edits.push({
        offset: insertOffset,
        insert: ` data-allurbase-source="${sourceLoc}"`
      })
    }
    for (const child of node.children || []) visit(child)
  }
  for (const child of templateNode.children) visit(child)

  edits.sort((a, b) => b.offset - a.offset)
  let result = code
  for (const edit of edits) {
    result = result.slice(0, edit.offset) + edit.insert + result.slice(edit.offset)
  }
  return result
}

const transformedSource = transform(code, target)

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
      // Print a snippet of the render function for visual sanity check
      console.log('--- Render function (first 1500 chars) ---')
      console.log(templateResult.code.slice(0, 1500))
      console.log('---')
    }
  }

  if (descriptor.scriptSetup || descriptor.script) {
    const scriptResult = compileScript(descriptor, { id: 'spike-test' })
    console.log('Script compile: OK')
    console.log(`Script bindings:`, scriptResult.bindings ? Object.keys(scriptResult.bindings).length : 0, 'symbols')
  }
} catch (e) {
  console.log('THREW:')
  console.log(e.stack || e.message || e)
}
