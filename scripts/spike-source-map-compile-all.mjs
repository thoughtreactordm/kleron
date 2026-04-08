// Run our plugin's transform + Vue's SFC compile against EVERY .vue file in
// the renderer. Report any file where compilation fails. Quickly identifies
// whether there's a specific file that breaks.

import { readFileSync, readdirSync, statSync } from 'fs'
import { resolve, join, relative } from 'path'
import { parse as sfcParse, compileTemplate, compileScript } from '@vue/compiler-sfc'
import { parse, NodeTypes, ElementTypes } from '@vue/compiler-dom'

const ROOT = resolve('src/renderer/src')

function transform(code, target) {
  let ast
  try { ast = parse(code, {}) } catch { return code }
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
  const transformed = transform(code, rel)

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
