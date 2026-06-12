/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
// ---------------------------------------------------------------------------
// fetch-whisper — produce the pinned whisper.cpp CLI binary for a target
// ---------------------------------------------------------------------------
//
// whisper.cpp ships a prebuilt CLI only for Windows; Linux/macOS must be built
// from source. This script populates the per-platform tree that
// electron-builder bundles via `extraResources` (see electron-builder.yml),
// mirroring fetch-piper.cjs:
//
//   resources/whisper/<platform>-<arch>/whisper-cli(.exe)   the executable
//   resources/whisper/win32-x64/*.dll                       bundled GGML libs (win only)
//
// GGML models are NOT fetched here — they download on demand from Hugging Face
// at runtime (WhisperModelInstaller) into the user-data dir.
//
// Strategy per target:
//   - win32  → download the official prebuilt zip, extract whisper-cli.exe + dlls
//   - linux/darwin → download the source tarball and build a static whisper-cli
//                    via CMake (BUILD_SHARED_LIBS=OFF, GGML_OPENMP=OFF for max
//                    portability — no libgomp/libomp runtime dependency).
//
// Run BEFORE electron-builder, on a host matching the target OS (CI matrix).
// Defaults to the host platform/arch; override with --platform / --arch.
// These outputs are gitignored — this script is the source of truth for the
// pinned whisper.cpp version.
//
// Usage:
//   node scripts/fetch-whisper.cjs                 # host platform/arch
//   node scripts/fetch-whisper.cjs --platform win32 --arch x64
//   node scripts/fetch-whisper.cjs --force         # re-download/rebuild

const fs = require('fs')
const os = require('os')
const path = require('path')
const https = require('https')
const crypto = require('crypto')
const { execFileSync } = require('child_process')

// ── Pinned release ─────────────────────────────────────────────────────────
const WHISPER_VERSION = 'v1.8.6'
const REPO = 'https://github.com/ggml-org/whisper.cpp'
const SRC_TARBALL = `${REPO}/archive/refs/tags/${WHISPER_VERSION}.tar.gz`
const WIN_ZIP = `${REPO}/releases/download/${WHISPER_VERSION}/whisper-bin-x64.zip`

// SHA256 pins. Leave '' to bootstrap: the script prints the computed digest so
// a maintainer can paste it here; once set, mismatches abort the build.
const SHA256 = {
  // Source tarball — platform-agnostic (used for linux + darwin builds).
  [`whisper-${WHISPER_VERSION}-src.tar.gz`]:
    'f8e632016ceae556f3132a16c7f704be1e7715595041f474fa81a2b64c1abf7c',
  // Windows prebuilt zip.
  'whisper-bin-x64.zip': 'b07ea0b1b4115a38e1a7b07debf581f0b77d999925f8acb8f39d322b0ba0a822'
}

// Files lifted out of the Windows prebuilt zip's Release/ dir.
const WIN_ARTIFACTS = [
  'whisper-cli.exe',
  'whisper.dll',
  'ggml.dll',
  'ggml-base.dll',
  'ggml-cpu.dll'
]

// ── CLI args ───────────────────────────────────────────────────────────────
function parseArgs() {
  const args = process.argv.slice(2)
  const out = { platform: process.platform, arch: process.arch, force: false }
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--platform') out.platform = args[++i]
    else if (args[i] === '--arch') out.arch = args[++i]
    else if (args[i] === '--force') out.force = true
  }
  return out
}

// ── Helpers ────────────────────────────────────────────────────────────────
function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest)
    const get = (u, redirects) => {
      if (redirects > 10) return reject(new Error(`Too many redirects for ${u}`))
      https
        .get(u, { headers: { 'User-Agent': 'kleron-fetch-whisper' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume()
            return get(new URL(res.headers.location, u).toString(), redirects + 1)
          }
          if (res.statusCode !== 200) {
            res.resume()
            return reject(new Error(`HTTP ${res.statusCode} for ${u}`))
          }
          res.pipe(file)
          file.on('finish', () => file.close(() => resolve()))
        })
        .on('error', (e) => {
          fs.rm(dest, { force: true }, () => reject(e))
        })
    }
    get(url, 0)
  })
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function verify(file, key) {
  const digest = sha256(file)
  const pinned = SHA256[key]
  if (!pinned) {
    console.warn(
      `  ⚠ no SHA256 pin for ${key}; computed ${digest}\n    → paste this into SHA256[] to lock it.`
    )
    return
  }
  if (digest !== pinned) {
    throw new Error(`SHA256 mismatch for ${key}\n  expected ${pinned}\n  got      ${digest}`)
  }
  console.log(`  ✓ sha256 ${key}`)
}

function run(cmd, args, opts) {
  console.log(`  $ ${cmd} ${args.join(' ')}`)
  execFileSync(cmd, args, { stdio: 'inherit', ...opts })
}

// ── Build paths ────────────────────────────────────────────────────────────
const ROOT = path.join(__dirname, '..')

function outDir(platform, arch) {
  return path.join(ROOT, 'resources', 'whisper', `${platform}-${arch}`)
}

async function buildFromSource(platform, arch, work) {
  const tarball = path.join(work, 'src.tar.gz')
  console.log(`→ downloading source ${WHISPER_VERSION}`)
  await download(SRC_TARBALL, tarball)
  verify(tarball, `whisper-${WHISPER_VERSION}-src.tar.gz`)

  console.log('→ extracting')
  run('tar', ['-xf', tarball, '-C', work])
  const srcDir = path.join(work, `whisper.cpp-${WHISPER_VERSION.replace(/^v/, '')}`)
  if (!fs.existsSync(srcDir)) throw new Error(`Extracted source dir not found at ${srcDir}`)

  console.log('→ configuring (CMake, static, no OpenMP)')
  const buildDir = path.join(srcDir, 'build')
  run('cmake', [
    '-B',
    buildDir,
    '-S',
    srcDir,
    '-DCMAKE_BUILD_TYPE=Release',
    '-DBUILD_SHARED_LIBS=OFF',
    '-DGGML_OPENMP=OFF',
    '-DWHISPER_BUILD_TESTS=OFF',
    '-DWHISPER_BUILD_SERVER=OFF',
    '-DWHISPER_BUILD_EXAMPLES=ON'
  ])

  console.log('→ building whisper-cli')
  run('cmake', ['--build', buildDir, '--config', 'Release', '--target', 'whisper-cli', '-j'])

  // CMake drops example binaries under build/bin/.
  const built = path.join(buildDir, 'bin', 'whisper-cli')
  if (!fs.existsSync(built)) throw new Error(`Built binary not found at ${built}`)

  const dest = outDir(platform, arch)
  fs.mkdirSync(dest, { recursive: true })
  const target = path.join(dest, 'whisper-cli')
  fs.copyFileSync(built, target)
  fs.chmodSync(target, 0o755)
  console.log(`✓ ${target}`)
}

async function fetchWindowsPrebuilt(arch, work) {
  if (arch !== 'x64') throw new Error(`No Windows prebuilt for arch ${arch} (only x64)`)
  const zip = path.join(work, 'whisper-win.zip')
  console.log(`→ downloading Windows prebuilt ${WHISPER_VERSION}`)
  await download(WIN_ZIP, zip)
  verify(zip, 'whisper-bin-x64.zip')

  console.log('→ extracting')
  if (process.platform === 'win32') {
    run('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -Path '${zip}' -DestinationPath '${work}' -Force`
    ])
  } else {
    run('tar', ['-xf', zip, '-C', work])
  }

  const dest = outDir('win32', arch)
  fs.mkdirSync(dest, { recursive: true })
  for (const name of WIN_ARTIFACTS) {
    const src = path.join(work, 'Release', name)
    if (!fs.existsSync(src)) throw new Error(`Missing ${name} in extracted zip`)
    fs.copyFileSync(src, path.join(dest, name))
  }
  console.log(`✓ ${dest}`)
}

// ── Main ───────────────────────────────────────────────────────────────────
async function main() {
  const { platform, arch, force } = parseArgs()
  const dest = outDir(platform, arch)
  const exe = platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

  if (!force && fs.existsSync(path.join(dest, exe))) {
    console.log(`whisper-cli already present at ${dest} (use --force to rebuild)`)
    return
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-whisper-'))
  try {
    console.log(`Building whisper.cpp ${WHISPER_VERSION} for ${platform}-${arch}`)
    if (platform === 'win32') {
      await fetchWindowsPrebuilt(arch, work)
    } else if (platform === 'linux' || platform === 'darwin') {
      await buildFromSource(platform, arch, work)
    } else {
      throw new Error(`Unsupported platform: ${platform}`)
    }
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => {})
  }
}

main().catch((err) => {
  console.error(`\n✖ ${err.message}`)
  process.exit(1)
})
