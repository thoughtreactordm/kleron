/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
/**
 * Stage node-pty's shipped Node-API prebuilds into `node_modules/node-pty/build/Release/`
 * before `electron-builder` packages the app.
 *
 * Why this exists:
 * - Both native dependencies (`better-sqlite3` 13.x and `node-pty` 1.1.0) ship Node-API
 *   prebuilds (`prebuilds/<platform>-<arch>.node` for better-sqlite3; `prebuilds/<platform>-<arch>/`
 *   containing `pty.node`, `conpty.node`, `conpty_console_list.node`, `winpty-agent.exe`,
 *   `winpty.dll` and `conpty/` on Windows, or `pty.node` and `spawn-helper` on macOS/Linux).
 *   `electron-builder.yml` sets `npmRebuild: false` because rebuilding from source is
 *   unnecessary and fails on Windows (`winpty`'s `GetCommitHash.bat` exits 1 under node-gyp).
 * - `electron-builder.yml` excludes `**/node_modules/node-pty/prebuilds/**` so per-arch
 *   prebuilds do not conflict when merging universal macOS builds.
 * - `node-pty`'s runtime loader checks `build/Release`, `build/Debug`, then
 *   `prebuilds/<platform>-<arch>`, and `node-pty`'s own `scripts/prebuild.js` does not copy
 *   prebuilds into `build/Release/`. Without this step, a package built with
 *   `npmRebuild: false` ships without a terminal binding.
 */
const fs = require('fs')
const path = require('path')

const PROJECT_DIR = path.join(__dirname, '..')

function parseArgs(argv) {
  let platform = process.platform
  let arch = process.arch

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--platform' && argv[i + 1]) {
      platform = argv[i + 1]
      i += 1
    } else if (arg.startsWith('--platform=')) {
      platform = arg.slice('--platform='.length)
    } else if (arg === '--arch' && argv[i + 1]) {
      arch = argv[i + 1]
      i += 1
    } else if (arg.startsWith('--arch=')) {
      arch = arg.slice('--arch='.length)
    }
  }

  return { platform, arch }
}

function copyDirectoryRecursive(srcDir, destDir, relPrefix = '') {
  fs.mkdirSync(destDir, { recursive: true })
  const entries = fs.readdirSync(srcDir, { withFileTypes: true })
  const staged = []

  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name)
    const destPath = path.join(destDir, entry.name)
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name

    if (entry.isDirectory()) {
      staged.push(...copyDirectoryRecursive(srcPath, destPath, relPath))
    } else {
      fs.copyFileSync(srcPath, destPath)
      if (entry.name === 'spawn-helper' && process.platform !== 'win32') {
        fs.chmodSync(destPath, 0o755)
      }
      staged.push(relPath)
    }
  }

  return staged
}

function main() {
  const { platform, arch } = parseArgs(process.argv.slice(2))
  const target = `${platform}-${arch}`
  const nodePtyDir = path.join(PROJECT_DIR, 'node_modules', 'node-pty')
  const prebuildDir = path.join(nodePtyDir, 'prebuilds', target)
  const releaseDir = path.join(nodePtyDir, 'build', 'Release')

  if (!fs.existsSync(prebuildDir) || !fs.statSync(prebuildDir).isDirectory()) {
    console.error(
      `[stage-native-prebuilds] Missing node-pty prebuild directory for ${target}: ${prebuildDir}\n` +
        'Ensure node_modules/node-pty is installed with its prebuilds/<platform>-<arch>/ folder intact.'
    )
    process.exit(1)
  }

  fs.rmSync(releaseDir, { recursive: true, force: true })
  const staged = copyDirectoryRecursive(prebuildDir, releaseDir)

  if (staged.length === 0) {
    console.error(
      `[stage-native-prebuilds] Prebuild directory for ${target} is empty: ${prebuildDir}`
    )
    process.exit(1)
  }

  console.log(
    `[stage-native-prebuilds] Staged ${staged.length} file(s) from ` +
      `node-pty/prebuilds/${target} -> node-pty/build/Release: ${staged.join(', ')}`
  )
}

main()
