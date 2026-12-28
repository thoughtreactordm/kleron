// Project claim registry: stops two live Kleron instances opening the same project, where two
// writers on one board would lose updates.
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { findLocalPathKey, isWindows } from '@shared/platform'

const claimDrops = createRepeatCollapser(60_000)
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ClaimHolder } from '../../shared/spaces'

interface ClaimEntry {
  pid: number

  build?: ClaimHolder['build']
  claimedAt: string
}
type ClaimMap = Record<string, ClaimEntry>

const REGISTRY_FILE = 'open-projects.json'
const LOCK_DIR = 'open-projects.lock'

const LOCK_STALE_MS = 5_000

/** Give up waiting for the lock after this and break it, rather than deadlock. */
const LOCK_TIMEOUT_MS = 3_000

let registryDir: string | null = null
let onChange: (() => void) | null = null
let thisBuild: ClaimHolder['build']

export function initProjectClaimRegistry(
  dir: string,
  onChangeCb?: () => void,
  build?: ClaimHolder['build']
): void {
  registryDir = dir
  onChange = onChangeCb ?? null
  thisBuild = build

  // A dev build shares the packaged build's directory, which a machine that never ran the packaged
  // app doesn't have yet.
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

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Taken once at startup. `os.uptime()` pauses during sleep on some platforms, so recomputing
 * would drift forward and make a live claim written before the sleep read as pre-boot.
 */
const BOOT_TIME_MS = Date.now() - os.uptime() * 1000

function isClaimPriorToCurrentBoot(claimedAt?: string): boolean {
  if (!claimedAt) return false
  const claimedTime = Date.parse(claimedAt)
  if (isNaN(claimedTime)) return false

  return claimedTime < BOOT_TIME_MS - 5_000
}

/**
 * On Windows, EPERM means an elevated or SYSTEM process, which is never a Kleron running as the
 * desktop user.
 */
export function isAlive(pid: number): boolean {
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    if (isWindows()) return false
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function readMap(): ClaimMap {
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath(), 'utf8')) as ClaimMap
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      recordDiagnostic({
        level: 'warn',
        tag: 'space:claim',
        msg: 'claim registry unreadable; starting from an empty map',
        data: { path: registryPath(), error: serializeError(err) }
      })
    }
    return {}
  }
}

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
        continue
      }
      if (age > LOCK_STALE_MS || Date.now() - start > LOCK_TIMEOUT_MS) {
        try {
          fs.rmdirSync(lp)
          recordDiagnostic({
            level: 'warn',
            tag: 'space:claim',
            msg: 'broke a stale claim lock',
            data: { lockPath: lp, ageMs: Math.round(age) }
          })
        } catch (err) {
          const { report, repeats } = claimDrops('lock-break', Date.now())
          if (report) {
            recordDiagnostic({
              level: 'debug',
              tag: 'space:claim',
              msg: 'breaking a stale claim lock failed; retrying',
              data: { lockPath: lp, ...(repeats ? { repeats } : {}), error: serializeError(err) }
            })
          }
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
    } catch (err) {
      const { report, repeats } = claimDrops('lock-release', Date.now())
      if (report) {
        recordDiagnostic({
          level: 'debug',
          tag: 'space:claim',
          msg: 'releasing the claim lock failed',
          data: { lockPath: lp, ...(repeats ? { repeats } : {}), error: serializeError(err) }
        })
      }
      // Already released (or broken by a stale-breaker) — nothing to do.
    }
  }
}

function mutate<T>(fn: (map: ClaimMap) => { result: T; changed: boolean }): T {
  return withLock(() => {
    const p = pruned(readMap())
    const { result, changed } = fn(p.map)
    if (p.changed || changed) writeMap(p.map)
    return result
  })
}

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

export function claimHolder(projectPath: string): ClaimHolder | null {
  const { map } = pruned(readMap())
  const key = findLocalPathKey(map, projectPath)
  const entry = key ? map[key] : undefined
  if (!entry || entry.pid === process.pid) return null
  return entry.build ? { pid: entry.pid, build: entry.build } : { pid: entry.pid }
}

export function isClaimedByOther(projectPath: string): boolean {
  return claimHolder(projectPath) !== null
}

export function listClaimedByOthers(): string[] {
  return Object.entries(pruned(readMap()).map)
    .filter(([, e]) => e.pid !== process.pid)
    .map(([proj]) => proj)
}
