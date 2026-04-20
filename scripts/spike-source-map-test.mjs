// Quick standalone test for the spike source-map plugin.
// Run with: node scripts/spike-source-map-test.mjs <path-to-vue-file>
// Dumps the original (with hex for whitespace) and the transformed output.

import { readFileSync } from 'fs'
import { resolve } from 'path'

// Use tsx-style import via dynamic-import-wrap so we can run the .ts file
// without compiling. For simplicity, we'll just inline the plugin logic here.
import { parse, NodeTypes, ElementTypes } from '@vue/compiler-dom'

const target = process.argv[2] || 'src/renderer/src/components/layout/ResizeHandle.vue'
const fullPath = resolve(target)
const code = readFileSync(fullPath, 'utf-8')

console.log('=== INPUT ===')
console.log(`File: ${target}`)
console.log(`Length: ${code.length} chars`)
console.log(`Has CRLF: ${code.includes('\r\n')}`)
console.log(
  `First 200 chars (hex): ${[...code.slice(0, 200)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' ')}`
)
console.log()
console.log('--- raw ---')
console.log(code)
console.log()

const ast = parse(code, {})
const templateNode = ast.children.find((c) => c.type === NodeTypes.ELEMENT && c.tag === 'template')
if (!templateNode) {
  console.log('No template block found!')
  process.exit(1)
}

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
      tag: node.tag,
      line: node.loc.start.line,
      col: node.loc.start.column,
      insert: ` data-allurbase-source="${sourceLoc}"`,
      beforeContext: code.slice(Math.max(0, insertOffset - 10), insertOffset),
      atOffset: code.slice(insertOffset, insertOffset + 20)
    })
  }
  for (const child of node.children || []) {
    visit(child)
  }
}

for (const child of templateNode.children) {
  visit(child)
}

console.log('=== EDITS (in source order) ===')
for (const e of edits) {
  console.log(`offset=${e.offset} line=${e.line} col=${e.col} tag=<${e.tag}>`)
  console.log(`  before: "${e.beforeContext.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`)
  console.log(`  at:     "${e.atOffset.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`)
  console.log(`  insert: "${e.insert}"`)
}
console.log()

// Apply in reverse offset order
edits.sort((a, b) => b.offset - a.offset)
let result = code
for (const edit of edits) {
  result = result.slice(0, edit.offset) + edit.insert + result.slice(edit.offset)
}

console.log('=== OUTPUT ===')
console.log(result)
