/**
 * The space registry (WS35-1, spec-hub "Space registry"). One persistent,
 * uncapped list of every project and workspace Kleron has opened, replacing
 * the old `recentProjects` / `recentWorkspaces` store keys (H4).
 *
 * Only the entry is stored. Runtime state (`live`, `inactive`, later
 * `unreachable`) is derived, and so is the icon: `project:spaceIcon` looks it
 * up from the local path on demand.
 */

export type SpaceKind = 'project' | 'workspace'

/** P1 creates only `local`; the other variants are reserved for P4 so it doesn't reshape this. */
export type SpaceLocation =
  | { type: 'local'; path: string } // folder or workspace file
  | { type: 'ssh'; host: string; path: string }
  | { type: 'devcontainer'; path: string } // local folder holding devcontainer.json

export interface SpaceEntry {
  /** Stable, survives rename and move. Never derived from the path. */
  id: string
  kind: SpaceKind
  name: string
  location: SpaceLocation
  pinned: boolean
  /** Fixed strip slot when pinned (H19). Absent when unpinned. */
  pinOrder?: number
  /** ISO-8601 */
  lastOpened: string
}

/** What an open records: the registry finds the entry by kind + location or mints one. */
export interface SpaceUpsert {
  kind: SpaceKind
  name: string
  location: SpaceLocation
}

/** The space's folder (or workspace file) on this machine, or null for a remote one. */
export function localPath(entry: SpaceEntry): string | null {
  return entry.location.type === 'ssh' ? null : entry.location.path
}

/** A space on this machine, flattened for lists and menus that open it by path. */
export interface LocalSpace {
  id: string
  kind: SpaceKind
  name: string
  path: string
  lastOpened: string
}

/** The local spaces of one kind, in registry order (most recently opened first). */
export function localSpaces(entries: readonly SpaceEntry[], kind: SpaceKind): LocalSpace[] {
  return entries.flatMap((e) =>
    e.kind === kind && e.location.type === 'local'
      ? [{ id: e.id, kind, name: e.name, path: e.location.path, lastOpened: e.lastOpened }]
      : []
  )
}

/** Two locations point at the same place. */
export function sameLocation(a: SpaceLocation, b: SpaceLocation): boolean {
  if (a.type !== b.type || a.path !== b.path) return false
  return a.type !== 'ssh' || (b.type === 'ssh' && a.host === b.host)
}

/**
 * P1's derived `live`: the one space this window has open. An open workspace
 * file is the workspace entry; otherwise the project entry at the open folder.
 */
export function liveSpaceId(
  entries: readonly SpaceEntry[],
  projectPath: string | null,
  workspaceFile: string | null
): string | null {
  if (!projectPath) return null
  const match = (kind: SpaceKind, path: string): SpaceEntry | undefined =>
    entries.find((e) => e.kind === kind && e.location.type === 'local' && e.location.path === path)
  return (
    ((workspaceFile && match('workspace', workspaceFile)) || match('project', projectPath))?.id ??
    null
  )
}

/** Ids of the pinned spaces, in their strip slot order (H19). */
export function pinnedIds(entries: readonly SpaceEntry[]): string[] {
  return entries
    .filter((e) => e.pinned)
    .sort((a, b) => (a.pinOrder ?? 0) - (b.pinOrder ?? 0))
    .map((e) => e.id)
}

/**
 * The whole pin order after moving `id` to just before `beforeId` (null = last),
 * ready for `spaces:reorderPins`. Unknown or unpinned ids leave it unchanged.
 */
export function movePin(
  entries: readonly SpaceEntry[],
  id: string,
  beforeId: string | null
): string[] {
  const order = pinnedIds(entries)
  if (!order.includes(id) || id === beforeId) return order
  const rest = order.filter((x) => x !== id)
  const at = beforeId === null ? -1 : rest.indexOf(beforeId)
  rest.splice(at < 0 ? rest.length : at, 0, id)
  return rest
}

/** Dropping `id` on `targetId`: it takes the target's slot, moving past it either way. */
export function dropPin(entries: readonly SpaceEntry[], id: string, targetId: string): string[] {
  const order = pinnedIds(entries)
  const from = order.indexOf(id)
  const to = order.indexOf(targetId)
  if (from < 0 || to < 0 || from === to) return order
  return movePin(entries, id, from < to ? (order[to + 1] ?? null) : targetId)
}
