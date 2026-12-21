// =============================================================================
// rustfmt
// =============================================================================
// What is left of `RustLanguageService` after WS15-8. Everything else it did —
// completions, hover, definitions, references, symbols, diagnostics, and the
// hand-rolled JSON-RPC transport underneath them — is now rust-analyzer running
// under `LanguageServerManager` alongside the TypeScript and Vue servers.
//
// Formatting stayed behind because it never went through the language server:
// rust-analyzer's `textDocument/formatting` shells out to `rustfmt` anyway, and
// going straight there keeps Rust on the same footing as Prettier and Biome in
// `renderer/formatting` — a one-shot process, no session, no document sync.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { spawn } from '../platform/process'
import { getCurrentProjectPath } from './projectState'

export type RustFormatResult = { ok: true; code: string } | { ok: false; error: string }

const FORMAT_TIMEOUT_MS = 10_000

function resolveInputPath(filePath: string): string {
  if (path.isAbsolute(filePath)) return path.resolve(filePath)
  const root = getCurrentProjectPath() ?? process.cwd()
  return path.resolve(root, filePath)
}

function findNearestFile(startDir: string, fileName: string): string | null {
  let current = startDir
  for (;;) {
    const candidate = path.join(current, fileName)
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function findRustProjectRoot(filePath: string): string {
  const resolved = resolveInputPath(filePath)
  const startDir =
    fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()
      ? resolved
      : path.dirname(resolved)
  const cargoToml = findNearestFile(startDir, 'Cargo.toml')
  if (cargoToml) return path.dirname(cargoToml)
  return getCurrentProjectPath() ?? startDir
}

/**
 * The crate's edition, because `rustfmt` reading a bare file has no manifest to
 * learn it from and parses `async`/`await` differently across editions. 2021 is
 * the fallback rather than rustfmt's own 2015 default, which fails on almost
 * anything modern.
 */
export function detectRustEdition(filePath: string): string {
  const resolved = resolveInputPath(filePath)
  const cargoToml = findNearestFile(path.dirname(resolved), 'Cargo.toml')
  if (!cargoToml) return '2021'

  try {
    const raw = fs.readFileSync(cargoToml, 'utf-8')
    const match = raw.match(/^\s*edition\s*=\s*["'](2015|2018|2021|2024)["']/m)
    return match?.[1] ?? '2021'
  } catch {
    // Cargo.toml unreadable: use the documented 2021 fallback edition
    return '2021'
  }
}

/**
 * Format `source` with `rustfmt`. Never rejects — a missing toolchain and a
 * syntax error are both `{ ok: false, error }`, and the caller leaves the buffer
 * as it was.
 */
export async function formatRust(input: {
  source: string
  filePath: string
}): Promise<RustFormatResult> {
  const filePath = resolveInputPath(input.filePath)
  const cwd = fs.existsSync(path.dirname(filePath))
    ? path.dirname(filePath)
    : findRustProjectRoot(filePath)
  const edition = detectRustEdition(filePath)

  return new Promise((resolve) => {
    const child = spawn('rustfmt', ['--emit', 'stdout', '--edition', edition], {
      cwd,
      stdio: 'pipe'
    })

    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve({ ok: false, error: `rustfmt timed out after ${FORMAT_TIMEOUT_MS / 1000}s` })
    }, FORMAT_TIMEOUT_MS)

    child.stdout.setEncoding('utf-8')
    child.stderr.setEncoding('utf-8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ ok: false, error: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve({ ok: true, code: stdout || input.source })
      else resolve({ ok: false, error: stderr.trim() || `rustfmt exited with code ${code}` })
    })

    child.stdin.end(input.source)
  })
}
