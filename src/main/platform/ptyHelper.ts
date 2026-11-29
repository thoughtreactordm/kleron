// node-pty spawn lifecycle (WS22-4): the macOS `spawn-helper` check, the
// executable lookup, and the retry-without-args fallback, shared by the
// terminal and the Preview dev server.
//
// - macOS: node-pty forks through a `spawn-helper` binary next to pty.node.
//   Packaging can drop it or strip its exec bit, and then every spawn dies.
//   `ensurePtySpawnHelper` restores it from the prebuilds and chmods it 0755.
// - Windows: node-pty picks ConPTY itself (winpty on old builds). Kleron
//   passes no backend options, and never retries without args, since a shell
//   that fails under ConPTY fails the same way bare.
// - Linux / macOS: an interactive shell whose login args fail is retried bare,
//   so a broken rc flag still opens a terminal.

import { isMac, isWindows } from '@shared/platform'
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import pty, { type IPty } from 'node-pty'
import { resolveExecutable } from './executable'

const nodeRequire = createRequire(__filename)

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function resolveNodePtyPackageRoot(): string | null {
  try {
    const resolved = path.resolve(path.dirname(nodeRequire.resolve('node-pty')), '..')
    return resolved.replace(
      `${path.sep}app.asar${path.sep}`,
      `${path.sep}app.asar.unpacked${path.sep}`
    )
  } catch {
    // node-pty is not resolvable here: callers treat a null root as "no helper to check"
    return null
  }
}

function resolveNodePtyNativeDir(packageRoot: string): string | null {
  const prebuilds = path.join('prebuilds', `${process.platform}-${process.arch}`)
  const relativeCandidates = [
    'build/Release',
    'build/Debug',
    prebuilds,
    path.join('lib', 'build', 'Release'),
    path.join('lib', 'build', 'Debug'),
    path.join('lib', prebuilds)
  ]

  return (
    relativeCandidates
      .map((relativePath) => path.join(packageRoot, relativePath))
      .find((candidate) => fs.existsSync(path.join(candidate, 'pty.node'))) ?? null
  )
}

/**
 * Make sure node-pty's macOS `spawn-helper` exists and is executable. Returns
 * a message saying what is wrong, or null when it is fine (always null off
 * macOS).
 */
export function ensurePtySpawnHelper(): string | null {
  if (!isMac()) return null

  const packageRoot = resolveNodePtyPackageRoot()
  if (!packageRoot) return 'Unable to resolve node-pty package root.'

  const nativeDir = resolveNodePtyNativeDir(packageRoot)
  if (!nativeDir) return `Unable to locate node-pty native pty.node under ${packageRoot}.`

  const helperPath = path.join(nativeDir, 'spawn-helper')
  if (!fs.existsSync(helperPath)) {
    const prebuildHelper = path.join(
      packageRoot,
      'prebuilds',
      `${process.platform}-${process.arch}`,
      'spawn-helper'
    )
    if (fs.existsSync(prebuildHelper)) {
      try {
        fs.mkdirSync(nativeDir, { recursive: true })
        fs.copyFileSync(prebuildHelper, helperPath)
      } catch (err) {
        // surfaced: returned as the problem message for the caller to report
        return `Unable to copy node-pty spawn-helper from ${prebuildHelper} to ${helperPath}: ${errorText(err)}`
      }
    }
  }

  if (!fs.existsSync(helperPath)) {
    return `node-pty spawn-helper is missing at ${helperPath}.`
  }

  try {
    fs.chmodSync(helperPath, 0o755)
  } catch (err) {
    // surfaced: returned as the problem message for the caller to report
    return `Unable to mark node-pty spawn-helper executable at ${helperPath}: ${errorText(err)}`
  }

  return null
}

/**
 * One line on the macOS `spawn-helper`'s path and mode, for spawn-failure
 * diagnostics. Null off macOS.
 */
export function ptySpawnHelperStatus(): string | null {
  if (!isMac()) return null

  const packageRoot = resolveNodePtyPackageRoot()
  if (!packageRoot) return 'node-pty helper: package root unresolved'

  const nativeDir = resolveNodePtyNativeDir(packageRoot)
  if (!nativeDir) return `node-pty helper: native dir unresolved under ${packageRoot}`

  const helperPath = path.join(nativeDir, 'spawn-helper')
  try {
    const stat = fs.statSync(helperPath)
    return `node-pty helper: ${helperPath} mode=${(stat.mode & 0o777).toString(8)}`
  } catch (err) {
    // surfaced: the error text is part of the returned diagnostic string
    return `node-pty helper: ${helperPath} unavailable (${errorText(err)})`
  }
}

export interface SpawnPtyOptions {
  cwd: string
  env: Record<string, string>
  /** TERM name node-pty reports. Default `xterm-256color`. */
  name?: string
  cols?: number
  rows?: number
  /**
   * Retry with no args when the spawn throws. For interactive shells only:
   * never on Windows, and pointless when there are no args to drop.
   */
  retryWithoutArgs?: boolean
}

/**
 * Spawn `file` in a PTY. Checks the macOS spawn-helper first (throwing its
 * message), resolves `file` on PATH, and applies the bare-shell retry when
 * asked.
 */
export function spawnPty(file: string, args: string[], opts: SpawnPtyOptions): IPty {
  const helperWarning = ensurePtySpawnHelper()
  if (helperWarning) throw new Error(helperWarning)

  const target = resolveExecutable(file) ?? file
  const ptyOptions = {
    name: opts.name ?? 'xterm-256color',
    cols: opts.cols ?? 80,
    rows: opts.rows ?? 30,
    cwd: opts.cwd,
    env: opts.env
  }

  try {
    return pty.spawn(target, args, ptyOptions)
  } catch (err) {
    if (!opts.retryWithoutArgs || isWindows() || args.length === 0) throw err

    console.warn(
      `[pty:spawn] Retrying interactive PTY without shell args after failure: ${errorText(err)}`
    )
    return pty.spawn(target, [], ptyOptions)
  }
}
