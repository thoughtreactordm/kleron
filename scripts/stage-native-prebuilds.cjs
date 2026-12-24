/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// Puts node-pty's Node-API prebuild where its loader looks. electron-builder excludes prebuilds/
// and sets npmRebuild: false (node-gyp fails on Windows). node-pty's loader checks build/Release
// before prebuilds/<platform>-<arch>, and its install does not copy there, so without this step
// the package has no terminal binding.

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
  const hostTarget = `${process.platform}-${process.arch}`
  const nodePtyDir = path.join(PROJECT_DIR, 'node_modules', 'node-pty')
  const prebuildDir = path.join(nodePtyDir, 'prebuilds', target)
  const releaseDir = path.join(nodePtyDir, 'build', 'Release')

  if (!fs.existsSync(prebuildDir) || !fs.statSync(prebuildDir).isDirectory()) {
    if (target === hostTarget && fs.existsSync(path.join(releaseDir, 'pty.node'))) {
      console.log(
        `[stage-native-prebuilds] No shipped prebuild for ${target}; keeping the binary ` +
          'node-pty compiled into build/Release at install time.'
      )
      return
    }
    console.error(
      `[stage-native-prebuilds] Missing node-pty prebuild directory for ${target}: ${prebuildDir}\n` +
        'Ensure node_modules/node-pty is installed with its prebuilds/<platform>-<arch>/ folder ' +
        'intact, or build on a host of the target platform so node-pty compiles at install.'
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
