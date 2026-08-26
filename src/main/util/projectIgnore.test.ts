import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import chokidar from 'chokidar'
import { createProjectIgnore, hasAsarSegment } from './projectIgnore'

let root: string

const write = (rel: string, contents = ''): string => {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, contents)
  return abs
}

const abs = (rel: string): string => path.join(root, rel)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-ignore-'))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('createProjectIgnore', () => {
  it('excludes build output that no .gitignore mentions', () => {
    const ignores = createProjectIgnore(root).ignores

    // The repro directory, plus the other outputs the same bug reaches through.
    expect(ignores(abs('release'))).toBe(true)
    expect(ignores(abs('release/win-unpacked/resources/default_app.asar'))).toBe(true)
    expect(ignores(abs('dist'))).toBe(true)
    expect(ignores(abs('out'))).toBe(true)
    expect(ignores(abs('build'))).toBe(true)
    expect(ignores(abs('target'))).toBe(true)
    expect(ignores(abs('node_modules'))).toBe(true)
    expect(ignores(abs('.git'))).toBe(true)
  })

  it('excludes a nested build directory, not just one at the root', () => {
    const ignores = createProjectIgnore(root).ignores
    expect(ignores(abs('packages/app/release'))).toBe(true)
    expect(ignores(abs('packages/app/node_modules/electron/dist'))).toBe(true)
  })

  it('keeps source files', () => {
    const ignores = createProjectIgnore(root).ignores
    expect(ignores(abs('src'))).toBe(false)
    expect(ignores(abs('src/main/index.ts'))).toBe(false)
    expect(ignores(abs('README.md'))).toBe(false)
  })

  it('never excludes the project root or a path outside it', () => {
    const ignores = createProjectIgnore(root).ignores
    expect(ignores(root)).toBe(false)
    expect(ignores(path.join(root, '..', 'sibling-project', 'dist'))).toBe(false)
    expect(ignores(path.resolve(root, '..'))).toBe(false)
  })

  it('honours the project .gitignore, including negations', () => {
    write('.gitignore', 'generated/\n*.log\n!keep.log\n')
    const { ignores, sources } = createProjectIgnore(root)

    expect(ignores(abs('generated'))).toBe(true)
    expect(ignores(abs('generated/schema.ts'))).toBe(true)
    expect(ignores(abs('debug.log'))).toBe(true)
    expect(ignores(abs('keep.log'))).toBe(false)
    expect(sources).toContain('.gitignore')
  })

  it('honours .git/info/exclude', () => {
    write('.git/info/exclude', 'scratch/\n')
    const { ignores, sources } = createProjectIgnore(root)

    expect(ignores(abs('scratch/notes.md'))).toBe(true)
    expect(sources).toContain('.git/info/exclude')
  })

  it('reports only the rule sets it actually loaded', () => {
    expect(createProjectIgnore(root).sources).toEqual(['built-in'])
    write('.gitignore', 'x\n')
    expect(createProjectIgnore(root).sources).toEqual(['built-in', '.gitignore'])
  })

  it('accepts the forward-slash paths chokidar hands it on Windows', () => {
    const { ignores } = createProjectIgnore(root)
    expect(ignores(`${root.replace(/\\/g, '/')}/release/win-unpacked`)).toBe(true)
    expect(ignores(`${root.replace(/\\/g, '/')}/src/main.ts`)).toBe(false)
  })
})

describe('hasAsarSegment', () => {
  it('matches the archive and anything the shim would resolve inside it', () => {
    expect(hasAsarSegment('resources/app.asar')).toBe(true)
    expect(hasAsarSegment('resources/app.asar/index.js')).toBe(true)
    expect(hasAsarSegment(String.raw`resources\app.asar\index.js`)).toBe(true)
    expect(hasAsarSegment('resources/App.ASAR')).toBe(true)
  })

  it('does not match a name that merely contains "asar"', () => {
    expect(hasAsarSegment('src/asartifacts.ts')).toBe(false)
    expect(hasAsarSegment('src/app.asar.txt')).toBe(false)
  })
})

describe('the watcher wiring', () => {
  // The bug was not that the rules were wrong but that the walker still
  // descended, so assert on what chokidar actually reached — not on the config.
  it('never reads inside an excluded directory', async () => {
    write('src/index.ts')
    write('release/win-unpacked/resources/default_app.asar', 'not-a-real-archive')
    write('node_modules/electron/dist/resources/default_app.asar', 'not-a-real-archive')

    const projectIgnore = createProjectIgnore(root)
    const seen: string[] = []
    const watcher = chokidar.watch(root, {
      ignored: (candidate: string) => projectIgnore.ignores(candidate),
      ignoreInitial: false,
      persistent: true
    })
    watcher.on('all', (_event, p) => seen.push(path.relative(root, p).replace(/\\/g, '/')))
    await new Promise<void>((resolve) => watcher.on('ready', () => resolve()))
    await watcher.close()

    expect(seen).toContain('src/index.ts')
    expect(seen.filter((p) => p.startsWith('release'))).toEqual([])
    expect(seen.filter((p) => p.startsWith('node_modules'))).toEqual([])
  })
})
