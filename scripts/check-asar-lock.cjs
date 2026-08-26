#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// =============================================================================
// Regression check: Kleron's project walker must not pin `.asar` archives.
// =============================================================================
//   npm run check:asar
//
// This CANNOT live in the vitest suite. Vitest runs in a plain node process,
// where Electron's asar `fs` shim is not installed — the pin under test simply
// cannot happen there, so the assertion would pass vacuously and forever. It has
// to run inside a real Electron main process, which is what this script is.
//
// The bug: Electron patches `fs` so that `stat`/`lstat` of any path ending in
// `.asar` opens the archive and caches its file descriptor in a process-global
// cache that is never evicted. A walker that stats a vendored archive pins it
// for the lifetime of the Kleron process, and the user's own electron-builder
// run then dies with `EBUSY: resource busy or locked` moving its output.
//
// Two assertions, in order:
//   1. The mechanism still exists in this Electron version. If Electron ever
//      stops pinning, this check must say so loudly rather than start passing
//      for the wrong reason.
//   2. Walking a project with the real ignore rules leaves the archive free.
// =============================================================================

const fs = require('fs')
const os = require('os')
const path = require('path')
const { app } = require('electron')

const REPO = path.join(__dirname, '..')
const REAL_ASAR = path.join(
  REPO,
  'node_modules',
  'electron',
  'dist',
  'resources',
  'default_app.asar'
)

/** Load the real `util/projectIgnore` — the check must not test a copy of it. */
function loadProjectIgnore() {
  const { buildSync } = require('esbuild')
  const built = buildSync({
    entryPoints: [path.join(REPO, 'src', 'main', 'util', 'projectIgnore.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'silent'
  })
  const module = { exports: {} }
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(
    module,
    module.exports,
    require
  )
  return module.exports
}

/** A project tree shaped like the repro: a gitignored Electron build output. */
function makeProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-asar-check-'))
  fs.writeFileSync(path.join(root, '.gitignore'), 'release/\n')
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'index.ts'), 'export {}\n')

  const resources = path.join(root, 'release', 'win-unpacked', 'resources')
  fs.mkdirSync(resources, { recursive: true })
  const asar = path.join(resources, 'default_app.asar')
  // Written with the shim off so building the fixture does not itself pin it.
  const previous = process.noAsar
  process.noAsar = true
  try {
    fs.writeFileSync(asar, fs.readFileSync(REAL_ASAR))
  } finally {
    process.noAsar = previous
  }
  return { root, asar }
}

/** The property under test: on Windows, an open handle blocks rename/unlink. */
function isPinned(asar) {
  const previous = process.noAsar
  process.noAsar = true
  try {
    fs.renameSync(asar, `${asar}.moved`)
    fs.renameSync(`${asar}.moved`, asar)
    return false
  } catch {
    return true
  } finally {
    process.noAsar = previous
  }
}

const failures = []
const check = (ok, label, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${!ok && detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

async function main() {
  // --- 1. The mechanism still exists -------------------------------------
  {
    const { asar } = makeProject()
    fs.lstatSync(asar) // the intercepted call
    const pinned = isPinned(asar)
    check(
      pinned,
      'Electron still pins a .asar on lstat',
      pinned ? undefined : 'shim changed — this check can no longer fail, so fix the check'
    )
  }

  // --- 2. The walker leaves it alone --------------------------------------
  {
    const { createProjectIgnore } = loadProjectIgnore()
    const { root, asar } = makeProject()
    const projectIgnore = createProjectIgnore(root)
    const { watch } = await import('chokidar')

    const reached = []
    const watcher = watch(root, {
      ignored: (candidate) => projectIgnore.ignores(candidate),
      ignoreInitial: false,
      persistent: true
    })
    watcher.on('all', (_event, p) => reached.push(path.relative(root, p).replace(/\\/g, '/')))
    await new Promise((resolve) => watcher.on('ready', resolve))
    await watcher.close()

    check(reached.includes('src/index.ts'), 'the watcher still sees source files')
    check(
      !reached.some((p) => p.startsWith('release')),
      'the watcher never descends into the ignored output dir',
      reached.filter((p) => p.startsWith('release')).join(', ') || undefined
    )
    check(!isPinned(asar), 'the archive is free after the walk', 'EBUSY means it was pinned')
  }
}

app.whenReady().then(async () => {
  let code = 0
  try {
    await main()
    code = failures.length === 0 ? 0 : 1
  } catch (error) {
    console.error(error)
    code = 1
  }
  console.log(failures.length === 0 ? '\nasar-lock check passed' : `\nFAILED: ${failures.length}`)
  app.exit(code)
})
