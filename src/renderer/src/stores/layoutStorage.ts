/**
 * Single owner of every layout-snapshot read/write (WS17-4).
 *
 * Keys:
 *   layout-state-v3:chat[:projectPath]
 *   layout-state-v3:editor[:projectPath]
 *   layout-mode-v2:<spaceKey>
 *   layout-mode-v1 (global fallback)
 *   layout-preset-v1:<mode> (last picked anywhere; the default for a new project)
 *   layout-preset-v1:<mode>:<projectPath>
 *   layout-preset-state-v1:<mode>:<encoded preset name>[:projectPath]
 *
 * The v3 snapshot is always the live layout of the project's active preset. The preset-state
 * slots hold only the presets that were switched away from, so an older build ignores them.
 *
 * Early WS17 drafts stored the second mode as `agent`. Reads still accept
 * those keys and rewrite them to `editor` on the next persist.
 *
 * Callers pass `mode` (and optionally `projectPath`). WS16-7 can add a
 * canonical project key here without hunting through the layout store.
 * No other module may touch these localStorage keys.
 */

import type { SerializedDockview } from 'dockview-core'
import type { WorkspaceMode } from '@shared/panels'
import { renameLegacyPanels } from '@shared/panelId'

export const LAYOUT_SNAPSHOT_PREFIX = 'layout-state-v3'
export const LAYOUT_MODE_KEY = 'layout-mode-v1'
export const LAYOUT_MODE_V2_PREFIX = 'layout-mode-v2'
export const LAYOUT_PRESET_PREFIX = 'layout-preset-v1'
export const LAYOUT_PRESET_STATE_PREFIX = 'layout-preset-state-v1'
export const LEGACY_V2_KEY = 'layout-state-v2'
export const LEGACY_V1_KEY = 'layout-state-v1'

/** Draft token for Editor Mode before the shipped name landed. */
const LEGACY_EDITOR_TOKEN = 'agent'

function tokensFor(mode: WorkspaceMode): string[] {
  return mode === 'editor' ? ['editor', LEGACY_EDITOR_TOKEN] : [mode]
}

function keyFor(prefix: string, token: string, projectPath?: string | null): string {
  const base = `${prefix}:${token}`
  return projectPath ? `${base}:${projectPath}` : base
}

export function snapshotKey(mode: WorkspaceMode, projectPath?: string | null): string {
  return keyFor(LAYOUT_SNAPSHOT_PREFIX, mode, projectPath)
}

export function presetKey(mode: WorkspaceMode, projectPath?: string | null): string {
  return keyFor(LAYOUT_PRESET_PREFIX, mode, projectPath)
}

/** The name is encoded because a custom preset's may contain the `:` separator. */
export function presetStateKey(
  mode: WorkspaceMode,
  name: string,
  projectPath?: string | null
): string {
  return keyFor(`${LAYOUT_PRESET_STATE_PREFIX}:${mode}`, encodeURIComponent(name), projectPath)
}

export function modeKey(spaceKey?: string | null): string {
  return spaceKey ? `${LAYOUT_MODE_V2_PREFIX}:${spaceKey}` : LAYOUT_MODE_KEY
}

function getItem(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function setItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function removeItem(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

export function parseWorkspaceMode(raw: string | null | undefined): WorkspaceMode | null {
  if (raw === 'chat') return 'chat'
  if (raw === 'editor' || raw === LEGACY_EDITOR_TOKEN) return 'editor'
  return null
}

export function hasV3Snapshot(mode: WorkspaceMode, projectPath?: string | null): boolean {
  return tokensFor(mode).some(
    (token) => getItem(keyFor(LAYOUT_SNAPSHOT_PREFIX, token, projectPath)) != null
  )
}

export function readSnapshot(
  mode: WorkspaceMode,
  projectPath?: string | null
): SerializedDockview | null {
  for (const token of tokensFor(mode)) {
    const raw = getItem(keyFor(LAYOUT_SNAPSHOT_PREFIX, token, projectPath))
    if (!raw) continue
    const parsed = parseSnapshot(raw)
    if (parsed) return parsed
  }
  return null
}

export function writeSnapshot(
  mode: WorkspaceMode,
  state: SerializedDockview,
  projectPath?: string | null
): boolean {
  const ok = setItem(snapshotKey(mode, projectPath), JSON.stringify(state))
  if (ok && mode === 'editor') {
    removeItem(keyFor(LAYOUT_SNAPSHOT_PREFIX, LEGACY_EDITOR_TOKEN, projectPath))
  }
  return ok
}

export function parseSnapshot(raw: string): SerializedDockview | null {
  try {
    // A snapshot saved before a panel rename restores under the new id.
    return renameLegacyPanels(JSON.parse(raw) as SerializedDockview)
  } catch {
    return null
  }
}

export function readStoredMode(spaceKey?: string | null): WorkspaceMode | null {
  if (spaceKey) {
    const perSpace = parseWorkspaceMode(getItem(modeKey(spaceKey)))
    if (perSpace) return perSpace
  }
  return parseWorkspaceMode(getItem(LAYOUT_MODE_KEY))
}

export function writeStoredMode(mode: WorkspaceMode, spaceKey?: string | null): boolean {
  return setItem(modeKey(spaceKey), mode)
}

/** The preset this project last used, without the fallback to the global one. */
export function readProjectPreset(mode: WorkspaceMode, projectPath: string): string | null {
  return getItem(presetKey(mode, projectPath))
}

export function readStoredPreset(mode: WorkspaceMode): string | null {
  for (const token of tokensFor(mode)) {
    const hit = getItem(`${LAYOUT_PRESET_PREFIX}:${token}`)
    if (hit) return hit
  }
  return null
}

export function writeStoredPreset(mode: WorkspaceMode, name: string): boolean {
  const ok = setItem(presetKey(mode), name)
  if (ok && mode === 'editor') {
    removeItem(`${LAYOUT_PRESET_PREFIX}:${LEGACY_EDITOR_TOKEN}`)
  }
  return ok
}

export function writeProjectPreset(
  mode: WorkspaceMode,
  name: string,
  projectPath: string
): boolean {
  return setItem(presetKey(mode, projectPath), name)
}

export function hasPresetState(
  mode: WorkspaceMode,
  name: string,
  projectPath?: string | null
): boolean {
  return getItem(presetStateKey(mode, name, projectPath)) != null
}

export function readPresetState(
  mode: WorkspaceMode,
  name: string,
  projectPath?: string | null
): SerializedDockview | null {
  const raw = getItem(presetStateKey(mode, name, projectPath))
  return raw ? parseSnapshot(raw) : null
}

export function writePresetState(
  mode: WorkspaceMode,
  name: string,
  state: SerializedDockview,
  projectPath?: string | null
): boolean {
  return setItem(presetStateKey(mode, name, projectPath), JSON.stringify(state))
}

export function removePresetState(
  mode: WorkspaceMode,
  name: string,
  projectPath?: string | null
): void {
  removeItem(presetStateKey(mode, name, projectPath))
}

/** Every project's state for a preset: a deleted preset's must not reach a new one of that name. */
export function removePresetStateEverywhere(mode: WorkspaceMode, name: string): void {
  const base = presetStateKey(mode, name)
  const keys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && (key === base || key.startsWith(`${base}:`))) keys.push(key)
    }
  } catch {
    // Storage is unavailable, so there is nothing to remove.
  }
  for (const key of keys) removeItem(key)
}

export interface LegacyLayoutRead {
  /** Raw JSON string of the first legacy snapshot found. */
  raw: string
  /** Keys to delete after a successful v3 Chat Mode write. */
  keys: string[]
}

/**
 * Read a v1/v2 snapshot. Prefer the per-project v2 key, then the global v2
 * key, then v1. Callers must not invoke this when a v3 Chat Mode snapshot
 * already exists — migration is one-way and loss-averse.
 */
export function readLegacyLayout(projectPath?: string | null): LegacyLayoutRead | null {
  if (projectPath) {
    const projectKey = legacyV2Key(projectPath)
    const projectRaw = getItem(projectKey)
    if (projectRaw) return { raw: projectRaw, keys: [projectKey] }

    const globalV2 = getItem(LEGACY_V2_KEY)
    const globalV1 = getItem(LEGACY_V1_KEY)
    const raw = globalV2 ?? globalV1
    if (!raw) return null
    const keys: string[] = []
    if (globalV2) keys.push(LEGACY_V2_KEY)
    if (globalV1) keys.push(LEGACY_V1_KEY)
    return { raw, keys }
  }

  const globalV2 = getItem(LEGACY_V2_KEY)
  const globalV1 = getItem(LEGACY_V1_KEY)
  const raw = globalV2 ?? globalV1
  if (!raw) return null
  const keys: string[] = []
  if (globalV2) keys.push(LEGACY_V2_KEY)
  if (globalV1) keys.push(LEGACY_V1_KEY)
  return { raw, keys }
}

function legacyV2Key(projectPath?: string | null): string {
  return projectPath ? `${LEGACY_V2_KEY}:${projectPath}` : LEGACY_V2_KEY
}

export function removeLegacyKeys(keys: string[]): void {
  for (const key of keys) removeItem(key)
}
