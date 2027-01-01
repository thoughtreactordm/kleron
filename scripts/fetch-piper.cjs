/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// Downloads the pinned Piper binary and default voice for one target, before electron-builder.
// Piper is not an npm module. Run on a host matching the target OS; outputs are gitignored, so
// this script is the source of the pinned version.

const fs = require('fs')
const path = require('path')
const https = require('https')
const crypto = require('crypto')
const { pipeline } = require('stream')
const { execFileSync } = require('child_process')

const PIPER_VERSION = '2023.11.14-2'
const PIPER_BASE = `https://github.com/rhasspy/piper/releases/download/${PIPER_VERSION}`

// Map our {platform-arch} → release asset filename. Piper publishes one
// archive per target; bsdtar (`tar`) extracts both .tar.gz and .zip.
const PIPER_ASSETS = {
  'linux-x64': 'piper_linux_x86_64.tar.gz',
  'darwin-x64': 'piper_macos_x64.tar.gz',
  'darwin-arm64': 'piper_macos_aarch64.tar.gz',
  'win32-x64': 'piper_windows_amd64.zip'
}

const VOICE_ID = 'en_US-lessac-medium'
const VOICE_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium'

// SHA256 pins. Leave '' to bootstrap: the script prints the computed digest so
// a maintainer can paste it here; once set, mismatches abort the build.
const SHA256 = {
  'piper_linux_x86_64.tar.gz': 'a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992',
  // macOS/Windows pins must be filled from a host of that OS (assets differ per platform).
  'piper_macos_x64.tar.gz': '',
  'piper_macos_aarch64.tar.gz': '',
  'piper_windows_amd64.zip': 'f3c58906402b24f3a96d92145f58acba6d86c9b5db896d207f78dc80811efcea',
  // Voice files are platform-agnostic — safe to pin here.
  'en_US-lessac-medium.onnx': '5efe09e69902187827af646e1a6e9d269dee769f9877d17b16b1b46eeaaf019f',
  'en_US-lessac-medium.onnx.json':
    'efe19c417bed055f2d69908248c6ba650fa135bc868b0e6abb3da181dab690a0'
}

const argv = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback
}
const platform = argOf('platform', process.platform)
const arch = argOf('arch', process.arch)
const force = argv.includes('--force')

const REPO_ROOT = path.resolve(__dirname, '..')
const PIPER_DIR = path.join(REPO_ROOT, 'resources', 'piper', `${platform}-${arch}`)
const VOICES_DIR = path.join(REPO_ROOT, 'resources', 'voices')

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest)
    const get = (u, redirects) => {
      https
        .get(u, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            if (redirects > 10) return reject(new Error('Too many redirects'))
            res.resume()
            // Location may be relative — resolve it against the current URL.
            const next = new URL(res.headers.location, u).toString()
            return get(next, redirects + 1)
          }
          if (res.statusCode !== 200) {
            res.resume()
            return reject(new Error(`GET ${u} → ${res.statusCode}`))
          }
          // Unlike pipe, this also fails when the connection drops mid-body.
          pipeline(res, file, (err) => {
            if (err) fs.rm(dest, { force: true }, () => reject(err))
            else resolve()
          })
        })
        .on('error', (err) => {
          fs.rm(dest, { force: true }, () => reject(err))
        })
    }
    get(url, 0)
  })
}

function verify(file, name) {
  const expected = SHA256[name]
  const digest = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  if (!expected) {
    console.warn(
      `  ⚠ no SHA256 pin for ${name} — computed ${digest} (paste into scripts/fetch-piper.cjs)`
    )
    return
  }
  if (digest !== expected) {
    throw new Error(`Checksum mismatch for ${name}: expected ${expected}, got ${digest}`)
  }
  console.log(`  ✓ checksum ok (${name})`)
}

async function fetchPiper() {
  const asset = PIPER_ASSETS[`${platform}-${arch}`]
  if (!asset) {
    throw new Error(
      `Unsupported target ${platform}-${arch}. Known: ${Object.keys(PIPER_ASSETS).join(', ')}`
    )
  }
  const piperExe = path.join(PIPER_DIR, platform === 'win32' ? 'piper.exe' : 'piper')
  if (fs.existsSync(piperExe) && !force) {
    console.log(`Piper already present at ${PIPER_DIR} (use --force to refresh)`)
    return
  }

  // Start from a clean target so re-runs don't trip over partial extractions.
  fs.rmSync(PIPER_DIR, { recursive: true, force: true })
  const stage = path.join(PIPER_DIR, '.stage')
  fs.mkdirSync(stage, { recursive: true })

  const archive = path.join(PIPER_DIR, asset)
  console.log(`Downloading Piper ${PIPER_VERSION} (${asset})…`)
  await download(`${PIPER_BASE}/${asset}`, archive)
  verify(archive, asset)

  // The archive contains a top-level `piper/` dir. Extract into a staging dir
  // (NOT named `piper`) so flattening the binary up doesn't collide with the
  // archive's own `piper/` directory name.
  console.log('Extracting…')
  if (platform === 'win32' && archive.endsWith('.zip')) {
    try {
      execFileSync('tar.exe', ['-xf', archive, '-C', stage], { stdio: 'inherit' })
    } catch {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Import-Module Microsoft.PowerShell.Archive; Expand-Archive -Path '${archive}' -DestinationPath '${stage}' -Force`
        ],
        { stdio: 'inherit' }
      )
    }
  } else {
    execFileSync('tar', ['-xf', archive, '-C', stage], { stdio: 'inherit' })
  }
  const top = path.join(stage, 'piper')
  const srcDir = fs.existsSync(top) && fs.statSync(top).isDirectory() ? top : stage
  for (const entry of fs.readdirSync(srcDir)) {
    fs.renameSync(path.join(srcDir, entry), path.join(PIPER_DIR, entry))
  }
  fs.rmSync(stage, { recursive: true, force: true })
  fs.rmSync(archive, { force: true })

  if (platform !== 'win32') fs.chmodSync(piperExe, 0o755)
  console.log(`Piper → ${PIPER_DIR}`)
}

async function fetchVoice() {
  fs.mkdirSync(VOICES_DIR, { recursive: true })
  for (const ext of ['onnx', 'onnx.json']) {
    const name = `${VOICE_ID}.${ext}`
    const dest = path.join(VOICES_DIR, name)
    if (fs.existsSync(dest) && !force) continue
    console.log(`Downloading voice ${name}…`)
    // Only a verified file gets the final name, which later runs take as good.
    const part = `${dest}.part`
    await download(`${VOICE_BASE}/${name}`, part)
    verify(part, name)
    fs.renameSync(part, dest)
  }
  console.log(`Voice → ${VOICES_DIR}/${VOICE_ID}.onnx`)
}

;(async () => {
  try {
    await fetchPiper()
    await fetchVoice()
    console.log('Done.')
  } catch (err) {
    console.error(`fetch-piper failed: ${err.message}`)
    process.exit(1)
  }
})()
