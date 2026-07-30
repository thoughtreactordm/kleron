/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('fs')
const path = require('path')
const { lspDependencyClosure } = require('./lsp-dependency-closure.cjs')

const PROJECT_DIR = path.join(__dirname, '..')

function chmodNodePtySpawnHelpers(rootDir) {
  const stack = [rootDir]

  while (stack.length > 0) {
    const dir = stack.pop()
    let entries

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
        continue
      }

      if (entry.name !== 'spawn-helper' || !fullPath.includes(`${path.sep}node-pty${path.sep}`)) {
        continue
      }

      fs.chmodSync(fullPath, 0o755)
    }
  }
}

// extraResources extraction can drop the executable bit from the Piper binary.
// Restore it (and on any leftover shared libs) on the POSIX targets.
function chmodPiperBinary(rootDir) {
  const stack = [rootDir]

  while (stack.length > 0) {
    const dir = stack.pop()
    let entries

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
        continue
      }

      const inPiperDir = fullPath.includes(`${path.sep}piper${path.sep}`)
      if (!inPiperDir) continue
      if (entry.name === 'piper' || entry.name.endsWith('.so') || entry.name.endsWith('.dylib')) {
        fs.chmodSync(fullPath, 0o755)
      }
    }
  }
}

// extraResources extraction can likewise drop the exec bit from whisper-cli.
function chmodWhisperBinary(rootDir) {
  const stack = [rootDir]

  while (stack.length > 0) {
    const dir = stack.pop()
    let entries

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
        continue
      }

      const inWhisperDir = fullPath.includes(`${path.sep}whisper${path.sep}`)
      if (!inWhisperDir) continue
      if (
        entry.name === 'whisper-cli' ||
        entry.name.endsWith('.so') ||
        entry.name.endsWith('.dylib')
      ) {
        fs.chmodSync(fullPath, 0o755)
      }
    }
  }
}

function resourcesDir(context) {
  if (context.electronPlatformName !== 'darwin') return path.join(context.appOutDir, 'resources')
  const appName = context.packager.appInfo.productFilename
  return path.join(context.appOutDir, `${appName}.app`, 'Contents', 'Resources')
}

/**
 * Fail the build if any language-server dependency stayed inside `app.asar`.
 *
 * The unpack list is computed in `electron-builder.asar-unpack.cjs`, but that
 * only means the list was *right* — it does not prove electron-builder acted on
 * it. This checks the artifact itself, which is the only thing that ships. A
 * module left in the archive is invisible until a user opens a `.vue` file in a
 * packaged build and the server dies on `Cannot find module`.
 */
function verifyLanguageServerClosure(context) {
  const unpackedDir = path.join(resourcesDir(context), 'app.asar.unpacked')

  // asar disabled (`--dir` debugging, `asar: false`): the app tree is plain
  // files already and there is nothing to unpack.
  if (!fs.existsSync(path.join(resourcesDir(context), 'app.asar'))) return

  const { packages } = lspDependencyClosure(PROJECT_DIR)
  // By name, and at either location: electron-builder rebuilds `node_modules`
  // from the production dependency graph, so a package nested on the build
  // machine can be hoisted to the root of the app.
  const names = [...new Set(packages.map((pkg) => pkg.name))]
  const missing = names.filter((name) => {
    const nested = packages
      .filter((pkg) => pkg.name === name)
      .map((pkg) => path.join(unpackedDir, pkg.relative, 'package.json'))
    return ![path.join(unpackedDir, 'node_modules', name, 'package.json'), ...nested].some((file) =>
      fs.existsSync(file)
    )
  })

  if (missing.length === 0) return

  throw new Error(
    `${missing.length} of ${names.length} language-server packages are still inside app.asar ` +
      `and unreadable by the spawned servers:\n  ${missing.join('\n  ')}\n` +
      'Check that electron-builder loaded `extends: file:electron-builder.asar-unpack.cjs`.'
  )
}

module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName
  if (platform === 'darwin') {
    chmodNodePtySpawnHelpers(context.appOutDir)
  }
  if (platform === 'darwin' || platform === 'linux') {
    chmodPiperBinary(context.appOutDir)
    chmodWhisperBinary(context.appOutDir)
  }
  verifyLanguageServerClosure(context)
}
