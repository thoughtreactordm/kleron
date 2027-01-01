// Electron-free: the registry is handed in by `ipc/spaceHandlers.ts` through
// `setSpaceEntriesSource` at startup. A Hub chat has no space of its own, so every space-scoped
// call names one by id or name.

import fs from 'fs'
import path from 'path'
import { getSpaceWorkspace, isSpaceLive } from '../services/projectState'
import {
  resolveSpaceQuery,
  type SpaceEntry,
  type SpaceId,
  type SpaceStatusReport
} from '../../shared/spaces'
import type { WorkspaceFile } from '../../shared/workspace'

let spaceEntries: () => SpaceEntry[] = () => []

/** Point the resolver at the registry. `ipc/spaceHandlers.ts` calls it once. */
export function setSpaceEntriesSource(source: () => SpaceEntry[]): void {
  spaceEntries = source
}

/** Every registered space, most recently opened first. */
export function listSpaceEntries(): SpaceEntry[] {
  return spaceEntries()
}

// The main window's last word on each live space's status, pushed on every change over
// `spaces:set-status`.
let statusReports = new Map<SpaceId, SpaceStatusReport>()

export type SpaceStatusReportsListener = (reports: readonly SpaceStatusReport[]) => void
const statusListeners = new Set<SpaceStatusReportsListener>()

/** Subscribe to live space status report pushes (`spaces:set-status`). Returns an unsubscribe function. */
export function onSpaceStatusReports(listener: SpaceStatusReportsListener): () => void {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}

/** Replace the live spaces' status reports. `ipc/spaceHandlers.ts` feeds it. */
export function setSpaceStatusReports(reports: readonly SpaceStatusReport[]): void {
  statusReports = new Map(reports.map((r) => [r.id, r]))
  for (const listener of statusListeners) listener(reports)
}

/** A live space's status report, or null when the window hasn't sent one. */
export function spaceStatusReport(id: SpaceId): SpaceStatusReport | null {
  return statusReports.get(id) ?? null
}

/** A registered space's PM root, live or not, or null when it can't be found on this machine. */
export function spacePmRoot(entry: SpaceEntry): string | null {
  const live = getSpaceWorkspace(entry.id)
  if (live) return live.folders.find((f) => f.id === live.pmRootId)?.path ?? null
  if (entry.location.type === 'ssh') return null
  if (entry.kind === 'project') return entry.location.path
  // An inactive workspace: its PM root is named in the workspace file, the way
  // `loadWorkspaceFile` reads it.
  try {
    const raw = JSON.parse(fs.readFileSync(entry.location.path, 'utf-8')) as WorkspaceFile
    const dir = path.dirname(entry.location.path)
    const folders = (raw.folders ?? []).map((f) => path.resolve(dir, f.path))
    const pm = path.resolve(dir, raw.pmRoot ?? '.')
    return folders.includes(pm) ? pm : (folders[0] ?? null)
  } catch {
    // workspace file missing or malformed (moved, deleted): the PM root is unknown
    return null
  }
}

/** Whether a space can take writes from the Hub: live here, with its PM root claimed by this window. */
function writable(entry: SpaceEntry): boolean {
  if (!isSpaceLive(entry.id)) return false
  const ws = getSpaceWorkspace(entry.id)
  return !!ws?.folders.find((f) => f.id === ws.pmRootId)?.available
}

function spaceLine(entry: SpaceEntry): string {
  return `${entry.name} (id ${entry.id}, ${isSpaceLive(entry.id) ? 'live' : 'inactive'})`
}

/** The spaces a refusal lists, so the agent can retry with one. */
function spaceList(entries: readonly SpaceEntry[]): string {
  if (entries.length === 0) return 'No spaces are registered yet: open a project first.'
  return `The spaces are: ${entries.map(spaceLine).join('; ')}.`
}

export type HubSpace = { root: string; entry: SpaceEntry } | { error: string }

/**
 * The PM root a Hub chat's call names. Reads reach every registered space from its `.kleron/`
 * files; writes need it live in this window, so no write lands in a project another Kleron holds
 * or nobody watches.
 */
export function resolveHubSpace(query: string | undefined, access: 'read' | 'write'): HubSpace {
  const entries = spaceEntries()
  if (!query?.trim()) {
    return {
      error:
        'This is a Hub chat, so it has no space of its own. Pass "space" with the id or name ' +
        `of the space to act on. ${spaceList(entries)}`
    }
  }
  const found = resolveSpaceQuery(entries, query)
  if (!found.ok) {
    return found.reason === 'ambiguous'
      ? {
          error:
            `More than one space is called "${query.trim()}": ` +
            `${found.matches.map(spaceLine).join('; ')}. Pass its id instead.`
        }
      : { error: `No space is called "${query.trim()}". ${spaceList(entries)}` }
  }
  const { entry } = found
  const root = spacePmRoot(entry)
  if (!root) return { error: `${entry.name} can't be reached from this machine.` }
  if (!fs.existsSync(root)) return { error: `${entry.name}'s folder ${root} no longer exists.` }
  if (access === 'write' && !writable(entry)) {
    return {
      error:
        `${entry.name} isn't open, so the Hub can only read it. Open the space, then ask ` +
        'again to change its board or wiki.'
    }
  }
  return { root, entry }
}
