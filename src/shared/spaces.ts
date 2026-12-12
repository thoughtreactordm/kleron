/**
 * The space registry (WS35-1, spec-hub "Space registry"). One persistent,
 * uncapped list of every project and workspace Kleron has opened, replacing
 * the old `recentProjects` / `recentWorkspaces` store keys (H4).
 *
 * Only the entry is stored. Runtime state (`live`, `inactive`, later
 * `unreachable`) is derived, and so is the icon: `project:spaceIcon` looks it
 * up from the local path on demand.
 */

import type { PermissionMode } from './adapters/types'
import type { ConversationOrigin } from './chatDb'
import type { ReasoningEffort } from './modelCapabilities'
import { sameLocalPath } from './platform'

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
  /**
   * Parked by Suspend (H24): not live, but its tile stays in the strip, dimmed,
   * for a one-click resume. Opening the space or closing it clears it. Stored,
   * unlike `live`, because it is the user's choice, like a pin.
   */
  suspended?: boolean
  /**
   * Familiars don't run here on their own: no scheduled jobs, no Agent To Do
   * pickups. Sending one here yourself still works. Absent means on.
   */
  familiarsOff?: boolean
  /** ISO-8601 */
  lastOpened: string
}

/**
 * Why Familiars' automatic runs skip a space: switched off on its menu, or no
 * git repo to cut a job's worktree from. Null when they run there.
 */
export type FamiliarsSkip = 'off' | 'no-git'

// ── Live spaces (WS35-9, spec-hub P2) ────────────────────────────────────────
// Frozen here first: the watcher card (WS35-10) and the per-space renderer
// stores (WS35-11) both key by it.

/**
 * A space's id everywhere at runtime (main's space contexts, per-space store
 * state, event payloads): its registry entry's `id`. Never a path: a space
 * keeps its id across a rename or a move.
 */
export type SpaceId = SpaceEntry['id']

/** One space loaded in main: what `space:list` reports and `space:live-changed` announces. */
export interface LiveSpace {
  id: SpaceId
  kind: SpaceKind
  /** The folder that owns `.kleron/` and `chat.db`; null when every folder is claimed elsewhere. */
  pmRoot: string | null
  /** The space on screen. At most one; none while the Hub shows. */
  visible: boolean
}

/**
 * The tag every change event main sends the renderer carries (WS35-10): file
 * and git changes, and the kanban, workstream, wiki and prose events. It lists
 * the live spaces the change belongs to. That is usually one, but more than one
 * when two live spaces share the changed folder or PM root.
 */
export interface SpaceTag {
  spaceIds: SpaceId[]
}

/**
 * The space a window's stores show once the live set is `spaces`: the visible
 * one, or, while the Hub shows, `prev` for as long as it stays live.
 */
export function shownSpaceAfter(prev: SpaceId | null, spaces: LiveSpace[]): SpaceId | null {
  const visible = spaces.find((s) => s.visible)
  if (visible) return visible.id
  return spaces.some((s) => s.id === prev) ? prev : null
}

/** Whether a change event belongs to the `shown` space. An untagged event always does. */
export function isForSpace(tag: Partial<SpaceTag> | undefined, shown: SpaceId | null): boolean {
  const ids = tag?.spaceIds
  return !ids || (shown !== null && ids.includes(shown))
}

/** What `space:open` takes: a local project folder or `.kleron-workspace.json`. */
export interface SpaceOpenInput {
  kind: SpaceKind
  path: string
  /** Name for a space the registry hasn't seen yet. Defaults to the basename. */
  name?: string
}

/**
 * The live other instance holding a claim (H28): its pid and which build it is.
 * `build` is absent for a claim written before WS35-19.
 */
export interface ClaimHolder {
  pid: number
  build?: 'packaged' | 'dev'
}

/** Where a refused space is open, for "It is open in …": "the packaged Kleron (pid 1234)". */
export function describeClaimHolder(holder: ClaimHolder | null | undefined): string {
  if (!holder) return 'another Kleron window'
  const who =
    holder.build === 'dev'
      ? 'a dev build of Kleron'
      : holder.build === 'packaged'
        ? 'the packaged Kleron'
        : 'another Kleron window'
  return `${who} (pid ${holder.pid})`
}

export type SpaceOpenResult =
  | { ok: true; spaceId: SpaceId; unavailable: string[] }
  /**
   * `claimed`: a live other instance holds it (H28), named by `holder`.
   * `unavailable`: no folder could be opened.
   */
  | { ok: false; reason: 'claimed' | 'unavailable'; unavailable: string[]; holder?: ClaimHolder }

/** `space:show` / `hide` / `suspend` / `close`. `unknown`: no live space has that id. */
export type SpaceLifecycleResult = { ok: true } | { ok: false; reason: 'unknown' }

// ── Status (H7 peek, H19 sort, WS35-23 `kleron_spaces_list`) ─────────────────

/** A live space at a glance: something waits on you, an agent or dev server runs, or neither. */
export type SpaceStatus = 'running' | 'idle' | 'needs-you'

/** `squad` is a Familiar's ask, or the app asking who takes a card (spec-familiar-squad R23). */
export type SpaceAttentionKind = 'permission' | 'ask_user' | 'approval' | 'squad' | 'unreachable'

/** A board's To Do, In Progress and In Review counts. */
export interface BoardCounts {
  todo: number
  doing: number
  review: number
}

/** A board's counts, from `getBoard`'s snapshot; null without a board. */
export function countBoard(snapshot: { cards: { status: string }[] } | null): BoardCounts | null {
  if (!snapshot) return null
  const count = (status: string): number => snapshot.cards.filter((c) => c.status === status).length
  return { todo: count('todo'), doing: count('in-progress'), review: count('in-review') }
}

/**
 * What the main window knows of a live space that main doesn't: the peek's
 * status, attention items, running chats and dev servers. The window pushes the
 * set on every change (`spaces:set-status`), so `kleron_spaces_list` reads it
 * without a round trip.
 */
export interface SpaceStatusReport {
  id: SpaceId
  status: SpaceStatus
  /** Oldest first. */
  attention: {
    kind: SpaceAttentionKind
    label: string
    /** epoch ms */
    createdAt: number
    /** Where it was raised: the chat's title, or the familiar's name. */
    context: string
    conversationId?: string
  }[]
  /** Chats with a turn running: the chat's title, what it is doing now, and its id. */
  agents: { name: string; step: string; conversationId?: string }[]
  devServers: string[]
}

// ── Hub dispatch (WS35-24, spec-hub H33–H35) ────────────────────────────────

/** A dispatched chat as `kleron_space_result` reports it (H35). */
export type DispatchStatus = 'running' | 'needs-you' | 'done' | 'failed'

/**
 * Main asks the main window to start a dispatched chat (`hub:dispatch`). Main
 * has already made the space live; the window adopts it if it's new to it,
 * creates the chat in the space's db and sends the prompt. It answers with
 * `hub:dispatch-reply` as soon as the chat exists, before the turn runs.
 */
export interface HubDispatchRequest {
  requestId: string
  spaceId: SpaceId
  /** How the window adopts a space main just woke: what `space:open` took, and its PM root. */
  space: { kind: SpaceKind; path: string; name: string; pmRoot: string }
  /** The chat's working directory: the space's default, as a new chat there would pin it. */
  cwd: string
  /** Who dispatched it, recorded on the chat: a Hub chat, or a Familiar's job. */
  origin: ConversationOrigin
  prompt: string
  /** The chat's title. Defaults to the prompt's first line. */
  title?: string
  /** Exact catalog `AgentConfig.id` to use (SH6). */
  agentId?: string
  /** A brand to use instead of the space's default agent. */
  agent?: string
  /** A model id (or the agent's id) to use instead of the default. */
  model?: string
  /** Explicit reasoning effort (`null` = provider default; `undefined` = inherit sticky). */
  effort?: ReasoningEffort | null
  /** This chat's permission mode, without changing the sticky default. Omitted, the space's own. */
  permissionMode?: PermissionMode
  /**
   * Run in an isolated worktree instead of the live branch. A prepared worktree
   * is one main already cut (a squad job's named branch): the chat adopts it.
   */
  worktree: boolean | PreparedWorktree
}

/**
 * Main asks the main window to start a squad Hub job's chat (`hub:dispatch-hub`,
 * spec-familiar-squad U34): a Hub chat, like a Familiar's thread, so there is
 * no space to adopt and no worktree. Answered on `hub:dispatch-reply`.
 */
export type HubJobDispatchRequest = Pick<
  HubDispatchRequest,
  | 'requestId'
  | 'origin'
  | 'prompt'
  | 'title'
  | 'agentId'
  | 'agent'
  | 'model'
  | 'effort'
  | 'permissionMode'
>

/** A worktree main cut for a dispatched chat. `id` is the folder name. */
export interface PreparedWorktree {
  id: string
  branch: string
  path: string
}

/**
 * How a dispatched chat's turn settled, from its messages (H35): the agent's
 * reply to the last prompt, failed when it ends on an error part, else done.
 * Null while no reply has landed. `kleron_space_result` and the Hub's dispatch
 * card both read it, from the db and from memory.
 */
export function dispatchOutcome<
  M extends { role: string; parts?: readonly { type: string; text?: string }[] }
>(
  messages: readonly M[]
): { status: 'done'; reply: M } | { status: 'failed'; reply: M; error: string } | null {
  const lastPrompt = messages.map((m) => m.role).lastIndexOf('user')
  const reply = messages
    .slice(lastPrompt + 1)
    .reverse()
    .find((m) => m.role === 'agent')
  if (!reply) return null
  const last = reply.parts?.[reply.parts.length - 1]
  if (last?.type === 'error') return { status: 'failed', reply, error: last.text ?? '' }
  return { status: 'done', reply }
}

/** A dispatched chat's state for the Hub's dispatch card (`hub:dispatch-status`), when its turn isn't in the window's memory. */
export interface DispatchStatusSnapshot {
  status: DispatchStatus
  /** The space it runs in, or null once that space isn't live. */
  spaceId: SpaceId | null
  error?: string
}

export type HubDispatchReply = { requestId: string } & (
  | {
      ok: true
      chatId: string
      /** The agent it runs, by label. */
      agent: string
      /** That agent's brand, e.g. `claude`. */
      brand?: string
      /** Whether it runs in a worktree (true when the mode forces isolation). */
      worktree: boolean
    }
  | { ok: false; error: string }
)

/**
 * The live set main keeps for the next launch (H26): every live space, and the
 * visible one. Rewritten on every lifecycle change.
 */
export interface PersistedLiveSpaces {
  ids: SpaceId[]
  visible: SpaceId | null
}

/**
 * A space that was live at the last quit but couldn't come back (H26). It drops
 * to Inactive. `missing`: its folder is gone. `claimed`: another Kleron instance
 * holds it. `unavailable`: it couldn't be opened for another reason.
 */
export interface SpaceRestoreFailure {
  name: string
  reason: 'missing' | 'claimed' | 'unavailable'
  /** Who holds it, for `claimed`. */
  holder?: ClaimHolder
}

function restoreWhy(failure: SpaceRestoreFailure): string {
  if (failure.reason === 'missing') return 'its folder is gone'
  if (failure.reason === 'claimed') return `it is open in ${describeClaimHolder(failure.holder)}`
  return "it couldn't be opened"
}

/** The one notice for the spaces a relaunch couldn't bring back: a title and why, per space. */
export function describeRestoreFailures(failures: SpaceRestoreFailure[]): {
  title: string
  description: string
} {
  if (failures.length === 1) {
    const [only] = failures
    const why = restoreWhy(only)
    return {
      title: `Couldn't reopen ${only.name}`,
      description: `${why.charAt(0).toUpperCase()}${why.slice(1)}. It is under Inactive in the Hub.`
    }
  }
  return {
    title: `Couldn't reopen ${failures.length} spaces`,
    description: `${failures.map((f) => `${f.name}: ${restoreWhy(f)}`).join('; ')}. They are under Inactive in the Hub.`
  }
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
  if (a.type !== b.type) return false
  if (a.type === 'ssh') return b.type === 'ssh' && a.host === b.host && a.path === b.path
  return sameLocalPath(a.path, b.path)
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
    entries.find(
      (e) => e.kind === kind && e.location.type === 'local' && sameLocalPath(e.location.path, path)
    )
  return (
    ((workspaceFile && match('workspace', workspaceFile)) || match('project', projectPath))?.id ??
    null
  )
}

/**
 * A space a Hub-chat tool named (H30): `ok` with its entry, or why it can't be
 * picked. `ambiguous` carries every space with that name, `unknown` none.
 */
export type SpaceQueryResult =
  | { ok: true; entry: SpaceEntry }
  | { ok: false; reason: 'unknown' | 'ambiguous'; matches: SpaceEntry[] }

/**
 * Find the space a tool argument names: an exact id first, then a name,
 * ignoring case and surrounding spaces. Two spaces with that name are
 * ambiguous, never a guess.
 */
export function resolveSpaceQuery(entries: readonly SpaceEntry[], query: string): SpaceQueryResult {
  const q = query.trim()
  const byId = entries.find((e) => e.id === q)
  if (byId) return { ok: true, entry: byId }
  const key = q.toLowerCase()
  const named = entries.filter((e) => e.name.trim().toLowerCase() === key)
  if (named.length === 1) return { ok: true, entry: named[0] }
  return { ok: false, reason: named.length ? 'ambiguous' : 'unknown', matches: named }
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
