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

// Minimal app.asar header reader so the audit below needs no extra dependency.
// Format: 16-byte preamble, then the header JSON string whose length is the
// uint32 at offset 12.
function readAsarHeader(asarPath) {
  const fd = fs.openSync(asarPath, 'r')
  try {
    const preamble = Buffer.alloc(16)
    const preambleRead = fs.readSync(fd, preamble, 0, 16, 0)
    if (preambleRead !== 16 || preamble.readUInt32LE(0) !== 4) {
      throw new Error(`${asarPath} is not a valid asar archive (bad preamble)`)
    }
    const headerSize = preamble.readUInt32LE(12)
    if (headerSize <= 0) {
      throw new Error(`${asarPath} has an invalid asar header size: ${headerSize}`)
    }
    const buf = Buffer.alloc(headerSize)
    let offset = 0
    while (offset < headerSize) {
      const bytesRead = fs.readSync(fd, buf, offset, headerSize - offset, 16 + offset)
      if (bytesRead === 0) {
        throw new Error(`${asarPath} asar header truncated: read ${offset} of ${headerSize} bytes`)
      }
      offset += bytesRead
    }
    const header = JSON.parse(buf.toString('utf8').replace(/\0+$/, ''))
    if (!header || typeof header.files !== 'object' || header.files === null) {
      throw new Error(`${asarPath} asar header has no files tree`)
    }
    return header
  } finally {
    fs.closeSync(fd)
  }
}

/**
 * Fail the build if anything beyond the allowlist (out/, package.json,
 * production node_modules) ended up in app.asar. The `files:` denylist era
 * packed ~547 MB of docs/media + docs/plans reference material into every
 * installer; this makes that class of regression a build failure instead of
 * a bloated download nobody notices.
 */
function verifyPackagedFileSet(context) {
  const asarPath = path.join(resourcesDir(context), 'app.asar')
  if (!fs.existsSync(asarPath)) return

  const header = readAsarHeader(asarPath)
  const topLevels = Object.keys(header.files)

  const required = ['node_modules', 'out', 'package.json']
  const missing = required.filter((name) => !topLevels.includes(name))
  if (missing.length > 0) {
    throw new Error(`app.asar is missing required top-level entries: ${missing.join(', ')}.`)
  }

  const allowed = new Set([
    'node_modules',
    'out',
    'package.json',
    'LICENSE',
    'LICENSE.txt',
    'LICENSE.md'
  ])
  const unexpected = topLevels.filter((name) => !allowed.has(name))
  if (unexpected.length > 0) {
    throw new Error(
      `app.asar contains unexpected top-level entries: ${unexpected.join(', ')}. ` +
        'Check the `files:` allowlist in electron-builder.yml.'
    )
  }

  // Deep audit: walk the whole files tree for things that must not ship.
  const maps = []
  const prebuilds = []
  const walk = (files, prefix) => {
    for (const [name, entry] of Object.entries(files)) {
      if (entry.files) {
        walk(entry.files, prefix ? `${prefix}/${name}` : name)
        continue
      }
      const fullPath = prefix ? `${prefix}/${name}` : name
      if (fullPath.endsWith('.map')) {
        maps.push(fullPath)
      }
      if (fullPath.includes('/node-pty/prebuilds/')) {
        prebuilds.push(fullPath)
      }
    }
  }
  walk(header.files, '')

  if (maps.length > 0) {
    throw new Error(
      `${maps.length} sourcemap (.map) file(s) leaked into app.asar ` +
        `(e.g. ${maps.slice(0, 5).join(', ')}). ` +
        'Check the `!**/*.map` exclusion in electron-builder.yml.'
    )
  }

  if (prebuilds.length > 0) {
    throw new Error(
      `${prebuilds.length} node-pty prebuild file(s) leaked into app.asar ` +
        `(e.g. ${prebuilds.slice(0, 5).join(', ')}).`
    )
  }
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
  verifyPackagedFileSet(context)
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
