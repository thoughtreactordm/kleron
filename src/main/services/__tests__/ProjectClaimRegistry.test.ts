import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  initProjectClaimRegistry,
  claimProject,
  releaseProject,
  releaseAllForThisProcess,
  isClaimedByOther,
  listClaimedByOthers,
  claimHolder
} from '../ProjectClaimRegistry'

// A PID that is alive but is NOT this process — the parent process. Used to
// simulate a claim held by another live Kleron instance.
const LIVE_OTHER_PID = process.ppid
// A PID extremely unlikely to be alive — simulates a crashed instance's stale
// claim, which must be pruned on read (the SIGKILL recovery path).
const DEAD_PID = 2_147_483_646

let dir: string

function writeRegistry(
  map: Record<string, { pid: number; build?: 'packaged' | 'dev'; claimedAt: string }>
): void {
  fs.writeFileSync(path.join(dir, 'open-projects.json'), JSON.stringify(map))
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-claim-'))
  initProjectClaimRegistry(dir)
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('ProjectClaimRegistry', () => {
  it('claims a free project and reports it as owned (not claimed by others)', () => {
    expect(claimProject('/proj/a')).toBe(true)
    expect(isClaimedByOther('/proj/a')).toBe(false)
    expect(listClaimedByOthers()).toEqual([])
  })

  it('re-claiming its own project succeeds (idempotent)', () => {
    expect(claimProject('/proj/a')).toBe(true)
    expect(claimProject('/proj/a')).toBe(true)
  })

  it('refuses a project held by a live OTHER instance', () => {
    writeRegistry({ '/proj/b': { pid: LIVE_OTHER_PID, claimedAt: 'x' } })
    expect(isClaimedByOther('/proj/b')).toBe(true)
    expect(listClaimedByOthers()).toEqual(['/proj/b'])
    expect(claimProject('/proj/b')).toBe(false)
  })

  it('reclaims a project whose owning instance has died (stale-lock recovery)', () => {
    writeRegistry({ '/proj/c': { pid: DEAD_PID, claimedAt: 'x' } })
    expect(isClaimedByOther('/proj/c')).toBe(false) // dead PID pruned on read
    expect(claimProject('/proj/c')).toBe(true)
  })

  it('prunes a claim created before system boot even if PID is alive (machine restart recovery)', () => {
    const preBootTime = new Date(Date.now() - (os.uptime() + 3600) * 1000).toISOString()
    writeRegistry({ '/proj/reboot': { pid: LIVE_OTHER_PID, claimedAt: preBootTime } })
    expect(isClaimedByOther('/proj/reboot')).toBe(false)
    expect(claimProject('/proj/reboot')).toBe(true)
  })

  it('keeps a live claim written just after boot, inside the drift margin, and prunes one just before', () => {
    const bootMs = Date.now() - os.uptime() * 1000
    writeRegistry({
      '/proj/after': { pid: LIVE_OTHER_PID, claimedAt: new Date(bootMs + 100).toISOString() },
      '/proj/margin': { pid: LIVE_OTHER_PID, claimedAt: new Date(bootMs - 3_000).toISOString() },
      '/proj/before': { pid: LIVE_OTHER_PID, claimedAt: new Date(bootMs - 6_000).toISOString() }
    })
    expect(listClaimedByOthers().sort()).toEqual(['/proj/after', '/proj/margin'])
    expect(isClaimedByOther('/proj/before')).toBe(false)
  })

  it('treats a malformed claimedAt as not pre-boot and falls back to the liveness check', () => {
    writeRegistry({
      '/proj/live': { pid: LIVE_OTHER_PID, claimedAt: 'not-a-date' },
      '/proj/dead': { pid: DEAD_PID, claimedAt: 'not-a-date' }
    })
    expect(isClaimedByOther('/proj/live')).toBe(true)
    expect(isClaimedByOther('/proj/dead')).toBe(false)
  })

  it('release frees this process’s claim', () => {
    claimProject('/proj/a')
    releaseProject('/proj/a')
    // After release the on-disk entry for /proj/a owned by us is gone.
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'open-projects.json'), 'utf8'))
    expect(raw['/proj/a']).toBeUndefined()
  })

  it('releaseAllForThisProcess drops every claim this process owns, keeping others', () => {
    claimProject('/proj/a')
    claimProject('/proj/x')
    writeRegistry({
      '/proj/a': { pid: process.pid, claimedAt: 'x' },
      '/proj/x': { pid: process.pid, claimedAt: 'x' },
      '/proj/other': { pid: LIVE_OTHER_PID, claimedAt: 'x' }
    })
    releaseAllForThisProcess()
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'open-projects.json'), 'utf8'))
    expect(raw['/proj/a']).toBeUndefined()
    expect(raw['/proj/x']).toBeUndefined()
    expect(raw['/proj/other']).toEqual({ pid: LIVE_OTHER_PID, claimedAt: 'x' })
  })

  it('records this build on its claims and names another instance’s (WS35-19)', () => {
    initProjectClaimRegistry(dir, undefined, 'dev')
    claimProject('/proj/a')
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'open-projects.json'), 'utf8'))
    expect(raw['/proj/a'].build).toBe('dev')
    // Its own claim has no other holder.
    expect(claimHolder('/proj/a')).toBeNull()

    writeRegistry({
      '/proj/dev': { pid: LIVE_OTHER_PID, build: 'dev', claimedAt: new Date().toISOString() },
      '/proj/old': { pid: LIVE_OTHER_PID, claimedAt: 'x' },
      '/proj/dead': { pid: DEAD_PID, build: 'packaged', claimedAt: 'x' }
    })
    expect(claimHolder('/proj/dev')).toEqual({ pid: LIVE_OTHER_PID, build: 'dev' })
    // A claim from before builds were recorded still names the pid.
    expect(claimHolder('/proj/old')).toEqual({ pid: LIVE_OTHER_PID })
    // Stale detection is unchanged: a dead holder is no holder.
    expect(claimHolder('/proj/dead')).toBeNull()
  })

  it('creates a registry directory that does not exist yet', () => {
    const nested = path.join(dir, 'packaged-userData')
    initProjectClaimRegistry(nested, undefined, 'dev')
    expect(claimProject('/proj/a')).toBe(true)
  })

  it('matches claims across case and separator variants on Windows', () => {
    const realPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      writeRegistry({
        'C:\\Users\\steph\\Pictures\\sony': { pid: LIVE_OTHER_PID, claimedAt: 'x' }
      })
      expect(isClaimedByOther('c:/users/steph/pictures/SONY/')).toBe(true)
      expect(claimProject('c:\\Users\\steph\\Pictures\\Sony')).toBe(false)

      expect(claimProject('C:\\Users\\steph\\Workspace\\App')).toBe(true)
      releaseProject('c:/users/steph/workspace/app/')
      const raw = JSON.parse(fs.readFileSync(path.join(dir, 'open-projects.json'), 'utf8'))
      expect(raw['C:\\Users\\steph\\Workspace\\App']).toBeUndefined()
    } finally {
      Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
    }
  })
})
