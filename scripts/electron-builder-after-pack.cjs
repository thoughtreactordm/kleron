/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('fs')
const path = require('path')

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

module.exports = async function afterPack(context) {
  const platform = context.electronPlatformName
  if (platform === 'darwin') {
    chmodNodePtySpawnHelpers(context.appOutDir)
  }
  if (platform === 'darwin' || platform === 'linux') {
    chmodPiperBinary(context.appOutDir)
    chmodWhisperBinary(context.appOutDir)
  }
}
