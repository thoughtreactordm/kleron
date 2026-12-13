// =============================================================================
// Project Claim Registry — cross-instance "who has this project open" lock.
// =============================================================================
// Kleron allows multiple app instances, but no two may open the SAME project
// (two watchers, two SQLite handles and two writers on one `.kleron/` board is a
// lost-update hazard). This module records `projectPath -> { pid, build, claimedAt }`
// in a JSON file shared by every instance, guarded by an atomic mkdir lockfile.
// `build` (packaged or dev) lets a refusal name the holder (H28, WS35-19).
//
// Stale-lock recovery is PID-liveness based: every read prunes entries whose
// owning process is gone (`process.kill(pid, 0)` throws ESRCH), so a SIGKILL'd
// instance never permanently blocks a project. The lockfile has an age breaker.
//
// Deliberately electron-free (the directory is injected via
// `initProjectClaimRegistry`) so the logic is unit-testable without an Electron
// stub — see stores/__tests__ conventions.
// =============================================================================

import { findLocalPathKey, isWindows } from '@shared/platform'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ClaimHolder } from '../../shared/spaces'

interface ClaimEntry {
  pid: number
  /** Absent in claims written before WS35-19. */
  build?: ClaimHolder['build']
  claimedAt: string
}
type ClaimMap = Record<string, ClaimEntry>

const REGISTRY_FILE = 'open-projects.json'
const LOCK_DIR = 'open-projects.lock'
/** A held lock older than this is assumed abandoned (holder crashed mid-write). */
const LOCK_STALE_MS = 5_000
/** Give up waiting for the lock after this and break it, rather than deadlock. */
const LOCK_TIMEOUT_MS = 3_000

let registryDir: string | null = null
let onChange: (() => void) | null = null
let thisBuild: ClaimHolder['build']

/**
 * Point the registry at a directory (typically `app.getPath('userData')`) and
 * register an optional local-change callback (used to notify this instance's
 * renderer). `build` is recorded on this instance's claims so another
 * instance's refusal can name it. Call once at startup before any claim/release.
 */
export function initProjectClaimRegistry(
  dir: string,
  onChangeCb?: () => void,
  build?: ClaimHolder['build']
): void {
  registryDir = dir
  onChange = onChangeCb ?? null
  thisBuild = build
  // A dev build shares the packaged build's directory, which a machine that
  // never ran the packaged app doesn't have yet.
  fs.mkdirSync(dir, { recursive: true })
}

function requireDir(): string {
  if (!registryDir) throw new Error('ProjectClaimRegistry not initialized')
  return registryDir
}
function registryPath(): string {
  return path.join(requireDir(), REGISTRY_FILE)
}
function lockPath(): string {
  return path.join(requireDir(), LOCK_DIR)
}

/** Synchronous sleep without a busy loop — parks the thread for `ms`. */
function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Wall-clock time this OS session booted, taken once at startup. Recomputing
 * it per call from `os.uptime()` would let the value drift forward on
 * platforms whose uptime clock pauses during sleep or hibernation, and a
 * live claim written before the machine slept would then read as pre-boot.
 */
const BOOT_TIME_MS = Date.now() - os.uptime() * 1000

/**
 * Has this machine rebooted since the claim was recorded?
 * A claim created before the system's current boot time cannot belong to any
 * process running in the current OS session.
 */
function isClaimPriorToCurrentBoot(claimedAt?: string): boolean {
  if (!claimedAt) return false
  const claimedTime = Date.parse(claimedAt)
  if (isNaN(claimedTime)) return false
  // Allow a 5s margin for clock drift / time-resolution differences.
  return claimedTime < BOOT_TIME_MS - 5_000
}

/**
 * Is `pid` a live process?
 * On Windows, a non-elevated user process can signal/query any process running in the
 * same logon session. An EPERM error indicates an elevated or SYSTEM-owned process (e.g.
 * svchost.exe), which is never an instance of Kleron running as the desktop user.
 */
export function isAlive(pid: number): boolean {
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // ESRCH means the process is gone; EPERM means it exists but is not ours (handled below)
    if (isWindows()) return false
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function readMap(): ClaimMap {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath(), 'utf8')) as ClaimMap
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    // no registry file yet, or it is corrupt: start from an empty claim map
    return {}
  }
}

/** Return a copy with dead-PID and pre-reboot entries dropped, plus whether anything changed. */
function pruned(map: ClaimMap): { map: ClaimMap; changed: boolean } {
  let changed = false
  const out: ClaimMap = {}
  for (const [proj, entry] of Object.entries(map)) {
    if (
      entry &&
      typeof entry.pid === 'number' &&
      !isClaimPriorToCurrentBoot(entry.claimedAt) &&
      isAlive(entry.pid)
    ) {
      out[proj] = entry
    } else {
      changed = true
    }
  }
  return { map: out, changed }
}

function writeMap(map: ClaimMap): void {
  const tmp = `${registryPath()}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2))
  fs.renameSync(tmp, registryPath())
}

/** Run `fn` while holding the cross-process lock (atomic mkdir + age breaker). */
function withLock<T>(fn: () => T): T {
  const lp = lockPath()
  const start = Date.now()
  for (;;) {
    try {
      fs.mkdirSync(lp)
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
      let age = Infinity
      try {
        age = Date.now() - fs.statSync(lp).mtimeMs
      } catch {
        // lock vanished between mkdir and stat: retry immediately
        continue
      }
      if (age > LOCK_STALE_MS || Date.now() - start > LOCK_TIMEOUT_MS) {
        try {
          fs.rmdirSync(lp)
        } catch {
          // Another instance broke it first — fine, retry the mkdir.
        }
        continue
      }
      sleepSync(25)
    }
  }
  try {
    return fn()
  } finally {
    try {
      fs.rmdirSync(lp)
    } catch {
      // Already released (or broken by a stale-breaker) — nothing to do.
    }
  }
}

/** Read → prune → mutate → write, all under the lock. */
function mutate<T>(fn: (map: ClaimMap) => { result: T; changed: boolean }): T {
  return withLock(() => {
    const p = pruned(readMap())
    const { result, changed } = fn(p.map)
    if (p.changed || changed) writeMap(p.map)
    return result
  })
}

/**
 * Claim `projectPath` for this process. Returns `false` if a live OTHER instance
 * already holds it (its own claim, a dead instance's stale claim, or no claim all
 * succeed and (re)assign it to this process).
 */
export function claimProject(projectPath: string): boolean {
  const ok = mutate((map) => {
    const key = findLocalPathKey(map, projectPath) ?? projectPath
    const existing = map[key]
    if (existing && existing.pid !== process.pid && isAlive(existing.pid)) {
      return { result: false, changed: false }
    }
    map[key] = { pid: process.pid, build: thisBuild, claimedAt: new Date().toISOString() }
    return { result: true, changed: true }
  })
  if (ok) onChange?.()
  return ok
}

/** Release this process's claim on `projectPath` (no-op if it holds none). */
export function releaseProject(projectPath: string): void {
  const released = mutate((map) => {
    const key = findLocalPathKey(map, projectPath)
    if (key && map[key]?.pid === process.pid) {
      delete map[key]
      return { result: true, changed: true }
    }
    return { result: false, changed: false }
  })
  if (released) onChange?.()
}

/** Release every claim owned by this process (call on quit). */
export function releaseAllForThisProcess(): void {
  const released = mutate((map) => {
    let changed = false
    for (const [proj, entry] of Object.entries(map)) {
      if (entry.pid === process.pid) {
        delete map[proj]
        changed = true
      }
    }
    return { result: changed, changed }
  })
  if (released) onChange?.()
}

/** Read-only: the live OTHER instance holding `projectPath`, or null. */
export function claimHolder(projectPath: string): ClaimHolder | null {
  const { map } = pruned(readMap())
  const key = findLocalPathKey(map, projectPath)
  const entry = key ? map[key] : undefined
  if (!entry || entry.pid === process.pid) return null
  return entry.build ? { pid: entry.pid, build: entry.build } : { pid: entry.pid }
}

/** Read-only: is `projectPath` currently held by a live OTHER instance? */
export function isClaimedByOther(projectPath: string): boolean {
  return claimHolder(projectPath) !== null
}

/** Read-only: all project paths currently held by live OTHER instances. */
export function listClaimedByOthers(): string[] {
  return Object.entries(pruned(readMap()).map)
    .filter(([, e]) => e.pid !== process.pid)
    .map(([proj]) => proj)
}
