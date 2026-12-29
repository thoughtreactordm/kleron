#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// Must run in a real Electron main process: plain node has no asar fs shim, so the pin cannot
// happen there and the check would pass vacuously. Electron's fs caches a handle for any stat'd
// `.asar`, so a walker pins it and electron-builder fails with EBUSY.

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
async function loadProjectIgnore() {
  const { build } = await import('vite')
  const built = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      ssr: path.join(REPO, 'src', 'main', 'util', 'projectIgnore.ts'),
      write: false,
      rollupOptions: { output: { format: 'cjs' } }
    }
  })
  const module = { exports: {} }
  new Function('module', 'exports', 'require', built.output[0].code)(
    module,
    module.exports,
    require
  )
  return module.exports
}

const projects = []

function makeProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-asar-check-'))
  projects.push(root)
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

function removeProjects() {
  process.noAsar = true
  for (const root of projects) {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      // The archive the first check pins stays locked until this process exits.
    }
  }
}

const failures = []
const check = (ok, label, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${!ok && detail ? ` — ${detail}` : ''}`)
  if (!ok) failures.push(label)
}

async function main() {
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

  {
    const { createProjectIgnore } = await loadProjectIgnore()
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
  if (process.platform !== 'win32') {
    console.log('asar-lock check skipped: only Windows locks an open archive')
    return app.exit(0)
  }
  let code = 0
  try {
    await main()
    code = failures.length === 0 ? 0 : 1
  } catch (error) {
    console.error(error)
    code = 1
  } finally {
    removeProjects()
  }
  console.log(failures.length === 0 ? '\nasar-lock check passed' : `\nFAILED: ${failures.length}`)
  app.exit(code)
})
