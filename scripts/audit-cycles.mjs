#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Runtime import-cycle guard (WS47-2, spec-codebase-hardening §B2).
//
// Builds the static import graph of each scope and fails on any strongly
// connected component (a value cycle). Type-only imports (`import type`,
// `import { type X }` where every binding is a type, `export type … from`)
// are erased at build time and never form a runtime cycle, so they are
// skipped. Dynamic `import()` is lazy and skipped too.
//
// Scopes: src/main/ (must be cycle-free) and src/renderer/src/stores/ (starts
// with an allowlist of the known store cycles, which WS47's chat-store card
// empties). An allowlisted cycle may shrink or vanish; it may not grow, and a
// new one fails.
//
// Usage: node scripts/audit-cycles.mjs [--list]

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const SELF = fileURLToPath(import.meta.url)
const ROOT = resolve(dirname(SELF), '..')
const ALIASES = {
  '@shared/': 'src/shared/',
  '@renderer/': 'src/renderer/src/'
}
const EXTS = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.vue']

/**
 * Known store cycles, one entry per strongly connected component, as
 * repo-relative paths. A component passes when every file in it belongs to a
 * single allowlisted entry. Remove entries as MOD-6 breaks them.
 */
const STORE_ALLOWLIST = [
  // chat ↔ layout / contextCards / backgroundTasks / usage, worktrees → chat,
  // git ↔ layout: the spec's 13 store cycles, one component (MOD-6 breaks them).
  [
    'src/renderer/src/stores/backgroundTasks.ts',
    'src/renderer/src/stores/chat.ts',
    'src/renderer/src/stores/contextCards.ts',
    'src/renderer/src/stores/git.ts',
    'src/renderer/src/stores/layout.ts',
    'src/renderer/src/stores/terminal.ts',
    'src/renderer/src/stores/usage.ts',
    'src/renderer/src/stores/widgets.ts',
    'src/renderer/src/stores/worktrees.ts'
  ]
]

const SCOPES = [
  { name: 'main', dir: 'src/main', allowlist: [] },
  { name: 'stores', dir: 'src/renderer/src/stores', allowlist: STORE_ALLOWLIST }
]

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      if (entry === 'node_modules' || entry === '__tests__') continue
      walk(full, out)
    } else if (/\.(ts|tsx|mts|vue)$/.test(entry) && !/\.(test|spec|d)\.ts$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

function resolveSpecifier(fromFile, spec) {
  let base
  if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec)
  else {
    const alias = Object.keys(ALIASES).find((a) => spec.startsWith(a))
    if (!alias) return null
    base = join(ROOT, ALIASES[alias], spec.slice(alias.length))
  }
  const stripped = base.replace(/\.(js|mjs)$/, '')
  const candidates = [
    base,
    ...EXTS.map((e) => stripped + e),
    ...EXTS.map((e) => join(base, 'index' + e))
  ]
  for (const c of candidates) {
    if (existsSync(c) && statSync(c).isFile()) return c
  }
  return null
}

function scriptText(file) {
  const text = readFileSync(file, 'utf8')
  if (!file.endsWith('.vue')) return text
  // Concatenate every <script> block; template/style never import.
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
}

/** Value (runtime) import specifiers of a file. */
function valueImports(file) {
  const sf = ts.createSourceFile(
    file,
    scriptText(file),
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  )
  const specs = []
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt)) {
      const clause = stmt.importClause
      if (clause) {
        if (clause.isTypeOnly) continue
        const named = clause.namedBindings
        const allTypeNamed =
          !clause.name &&
          named &&
          ts.isNamedImports(named) &&
          named.elements.length > 0 &&
          named.elements.every((e) => e.isTypeOnly)
        if (allTypeNamed) continue
      }
      specs.push(stmt.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier) {
      if (stmt.isTypeOnly) continue
      const clause = stmt.exportClause
      if (
        clause &&
        ts.isNamedExports(clause) &&
        clause.elements.length > 0 &&
        clause.elements.every((e) => e.isTypeOnly)
      )
        continue
      specs.push(stmt.moduleSpecifier.text)
    }
  }
  return specs
}

/** Tarjan's SCC; returns components of size > 1 plus self-loops. */
function cycles(graph) {
  let index = 0
  const idx = new Map()
  const low = new Map()
  const onStack = new Set()
  const stack = []
  const out = []
  const strong = (v) => {
    idx.set(v, index)
    low.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)
    for (const w of graph.get(v)) {
      if (!idx.has(w)) {
        strong(w)
        low.set(v, Math.min(low.get(v), low.get(w)))
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)))
    }
    if (low.get(v) === idx.get(v)) {
      const comp = []
      let w
      do {
        w = stack.pop()
        onStack.delete(w)
        comp.push(w)
      } while (w !== v)
      if (comp.length > 1 || graph.get(v).has(v)) out.push(comp.sort())
    }
  }
  for (const v of graph.keys()) if (!idx.has(v)) strong(v)
  return out
}

/** One concrete cycle path inside a component, for a readable report. */
function samplePath(graph, comp) {
  const members = new Set(comp)
  const start = comp[0]
  const prev = new Map([[start, null]])
  const queue = [start]
  while (queue.length) {
    const v = queue.shift()
    for (const w of graph.get(v)) {
      if (!members.has(w)) continue
      if (w === start) {
        const path = [start]
        for (let p = v; p !== start; p = prev.get(p)) path.splice(1, 0, p)
        return [...path, start]
      }
      if (!prev.has(w)) {
        prev.set(w, v)
        queue.push(w)
      }
    }
  }
  return comp
}

export function auditScope(dir) {
  const abs = join(ROOT, dir)
  const files = walk(abs)
  const inScope = new Set(files)
  const graph = new Map()
  for (const f of files) {
    const edges = new Set()
    for (const spec of valueImports(f)) {
      const target = resolveSpecifier(f, spec)
      if (target && inScope.has(target)) edges.add(target)
    }
    graph.set(f, edges)
  }
  const rel = (p) => relative(ROOT, p).split(sep).join('/')
  return cycles(graph).map((comp) => {
    const members = new Set(comp)
    return {
      files: comp.map(rel),
      path: samplePath(graph, comp).map(rel),
      edges: comp.flatMap((v) =>
        [...graph.get(v)].filter((w) => members.has(w)).map((w) => [rel(v), rel(w)])
      )
    }
  })
}

function main() {
  const list = process.argv.includes('--list')
  let failed = false
  for (const scope of SCOPES) {
    const comps = auditScope(scope.dir)
    const offending = comps.filter(
      (c) => !scope.allowlist.some((allowed) => c.files.every((f) => allowed.includes(f)))
    )
    if (list) {
      console.log(`[audit:cycles] ${scope.name}: ${comps.length} cycle component(s)`)
      for (const c of comps) {
        console.log(`  component (${c.files.length} files):`)
        for (const [from, to] of c.edges) console.log(`    ${from} → ${to}`)
      }
    }
    for (const c of offending) {
      failed = true
      console.error(`[audit:cycles] ${scope.name}: value import cycle (${c.files.length} files)`)
      console.error('  ' + c.path.join('\n    → '))
      if (c.files.length > c.path.length - 1) console.error(`  component: ${c.files.join(', ')}`)
    }
  }
  if (failed) {
    console.error(
      '[audit:cycles] Break the cycle (inject a callback, move shared state down a layer, or use `import type`).'
    )
    process.exit(1)
  }
  console.log('[audit:cycles] no new value import cycles')
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) main()
