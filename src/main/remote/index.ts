/**
 * Kleron Remote's lifecycle (spec-kleron-remote D12).
 *
 * The one place outside this folder that knows the gateway exists. It starts
 * and stops with `remote.enabled`, and reads the settings the gateway needs so
 * the gateway itself reads none — which is what lets it be tested without
 * Electron.
 *
 * Nothing in core imports this module; `src/main/index.ts` calls
 * `initRemoteGateway()` once and never again.
 */
import { existsSync } from 'fs'
import { basename, resolve } from 'path'
import { app } from 'electron'
import { LEGACY_WORKTREE_STORE_KEY, worktreeStoreKey } from '@shared/storeKeys'
import { settingsService } from '../services/SettingsService'
import { listTaskBindings } from '../services/TaskWorktreeService'
import { createWorktree, isGitWorkTree } from '../git/WorktreeService'
import { broadcast, onBroadcast } from '../services/windowBroadcast'
import { callInvokeHandler, callMessageHandler } from '../ipc/typedIpc'
import { getMainWindow } from '../window/mainWindowRef'
import {
  getLivePmRoots,
  getLiveRoots,
  getPmRoot,
  getSpaceRoots,
  isSpaceLive,
  listLiveSpaces,
  runInSpace
} from '../services/projectState'
import { listSpaceEntries } from '../kleron-tools/spaces'
import { localPath } from '@shared/spaces'
import { store } from '../store'
import { RemoteGateway, type RemoteHost } from './RemoteGateway'
import { appendRemoteAudit } from './audit'
import { pairingUrl, tailnetHost } from './tailnet'
import type { RemoteGatewayStatus, RemotePairingStart, RemoteScope } from '@shared/remote/types'

/**
 * The desktop side of the gateway's seam — the only place the two meet.
 *
 * `invoke` and `send` go through `typedIpc`'s registry, which holds the very
 * listeners `ipcMain` holds, so a remote call runs the same handler the
 * renderer's does. That is load-bearing rather than tidy: `settings:getAll`
 * blanks secrets inside its handler (`src/main/ipc/settingsHandlers.ts:17`), so
 * a host that reached `settingsService` directly would hand a paired phone
 * every API token on the machine.
 */
/**
 * The isolation worktree bound to a conversation, from the records the
 * renderer persists.
 *
 * It reads them here rather than through an IPC handler because there is no
 * read channel for "the worktree of conversation X" — the renderer holds the
 * binding in a store it owns (`stores/worktrees.ts`, `worktrees.records`,
 * keyed by owning folder). The desktop's own renderer finds it in memory; a
 * device can't, and `worktree:` is denied to it, which is why the gateway has
 * to answer this question on its behalf (review).
 *
 * It answers it the way the desktop would. `forConversation` in that store
 * skips a worktree bound to a kanban card, because those land through Merge,
 * which drives the card to Done — so the desk would never pick one for a chat
 * either, and neither does this (review, round 6). Records are reconciled
 * against git only when a project opens, so a stale one can name a directory
 * that has since been removed; that is checked too.
 */
interface PersistedWorktree {
  id?: string
  path?: string
  status?: string
  agentLabel?: string
  conversationId?: string
}

/**
 * Worktree ids that belong to a kanban card, across the folders the desktop has
 * open.
 *
 * `null` means the bindings could not be read — the caller then resolves no
 * worktree at all, rather than risk pinning a device to a card's. Refusing the
 * start is recoverable (the chat carries on at the desk); running a phone in a
 * card's worktree is not.
 */
function cardBoundWorktreeIds(folder: string): Set<string> | null {
  try {
    const ids = new Set<string>()
    for (const binding of listTaskBindings(folder)) {
      if (binding.worktreeId) ids.add(binding.worktreeId)
    }
    return ids
  } catch (err) {
    console.warn('[remote] could not read card worktree bindings', { folder, err })
    return null
  }
}

/** The folders open on the desktop right now, across a multi-folder workspace. */
function liveRoots(): string[] {
  return [...new Set([...getLiveRoots(), ...getLivePmRoots()])]
}

/**
 * `blocked` is a conversation whose worktree a device may not have: a card owns
 * it, or the bindings that would say so could not be read. Distinct from `none`
 * because only `none` may be auto-provisioned — cutting a second worktree for a
 * blocked chat orphans one on disk and duplicates its record.
 */
export type WorktreeLookup =
  | { kind: 'found'; path: string }
  | { kind: 'blocked'; reason: 'card-bound' | 'bindings-unreadable' }
  | { kind: 'none' }

const NO_WORKTREE: WorktreeLookup = { kind: 'none' }

/** Search one open folder's persisted records for a conversation's worktree. */
function matchWorktreeInFolder(
  folder: string,
  records: unknown,
  conversationId: string
): WorktreeLookup {
  if (!Array.isArray(records)) return NO_WORKTREE
  let cardBound: Set<string> | null | undefined
  let blocked: WorktreeLookup | null = null
  for (const record of records as PersistedWorktree[]) {
    if (record?.conversationId !== conversationId) continue
    if (typeof record.path !== 'string' || record.path === '') continue
    if (cardBound === undefined) cardBound = cardBoundWorktreeIds(folder)
    if (!cardBound) return { kind: 'blocked', reason: 'bindings-unreadable' }
    // Per-folder records omit `id` (it is derived from the worktree directory
    // basename); keep `record.id` for unmigrated legacy records.
    const wtId = typeof record.id === 'string' && record.id ? record.id : basename(record.path)
    if (cardBound.has(wtId)) {
      blocked = { kind: 'blocked', reason: 'card-bound' }
      continue
    }
    if (!existsSync(record.path)) continue
    return { kind: 'found', path: record.path }
  }
  return blocked ?? NO_WORKTREE
}

/**
 * The worktree bound to a conversation, searched **only in the buckets of
 * folders the desktop currently has open**.
 *
 * The narrowing is not just tidiness. `listTaskBindings` opens a project's chat
 * database through `getChatDatabase`, which creates the directory, creates the
 * file if it is absent, runs the migrations and caches the handle for the rest
 * of the process. Reading bindings for a bucket belonging to a closed project
 * would therefore migrate that project's database as a side effect of a lookup
 * whose answer D13 was about to refuse anyway (review, round 7). Checking the
 * folder first is cheap and keeps the read where it belongs.
 */
export function lookupWorktree(
  conversationId: string,
  roots: string[] = liveRoots()
): WorktreeLookup {
  let blocked: WorktreeLookup | null = null
  // Primary: per-folder keys written by `stores/worktrees.ts` (`worktrees.records.<slug>-<hash>`).
  for (const folder of roots) {
    const match = matchWorktreeInFolder(folder, store.get(worktreeStoreKey(folder)), conversationId)
    if (match.kind === 'found') return match
    if (match.kind === 'blocked') blocked ??= match
  }

  // Fallback: legacy whole-map key (`worktrees.records`) for folders not yet migrated.
  const byFolder = store.get(LEGACY_WORKTREE_STORE_KEY) as
    Record<string, PersistedWorktree[]> | undefined
  if (!byFolder) return blocked ?? NO_WORKTREE
  const open = new Set(roots.map((root) => resolve(root)))
  for (const [folder, records] of Object.entries(byFolder)) {
    if (!open.has(resolve(folder))) continue
    const match = matchWorktreeInFolder(folder, records, conversationId)
    if (match.kind === 'found') return match
    if (match.kind === 'blocked') blocked ??= match
  }
  return blocked ?? NO_WORKTREE
}

/** The path alone; `blocked` and `none` both read as no worktree. */
export function worktreePathFor(
  conversationId: string,
  roots: string[] = liveRoots()
): string | null {
  const found = lookupWorktree(conversationId, roots)
  return found.kind === 'found' ? found.path : null
}

/** In-flight worktree creations keyed by conversation id to prevent duplicate cuts. */
const pendingWorktrees = new Map<string, Promise<string | null>>()

/**
 * Cut an isolated worktree inside `spaceId`'s git root for a conversation that
 * does not have one yet, and persist the binding under `worktreeStoreKey(root)`
 * so future remote starts and desktop hydration both reuse it.
 */
export async function ensureRemoteWorktreeFor(
  spaceId: string,
  conversationId: string,
  agentLabel: string,
  roots: string[] = getSpaceRoots(spaceId)
): Promise<string | null> {
  const inflight = pendingWorktrees.get(conversationId)
  if (inflight) return inflight

  const task = (async (): Promise<string | null> => {
    const existing = lookupWorktree(conversationId, roots)
    if (existing.kind === 'found') return existing.path
    if (existing.kind === 'blocked') return null

    let targetRoot: string | null = null
    for (const root of roots) {
      if (await isGitWorkTree(root)) {
        targetRoot = root
        break
      }
    }
    if (!targetRoot) return null

    const wt = await createWorktree({
      projectPath: targetRoot,
      folderPath: targetRoot,
      agentLabel: agentLabel || 'Remote',
      terminalId: `stream:${conversationId}`
    })

    const key = worktreeStoreKey(targetRoot)
    const prev = store.get(key)
    const list: PersistedWorktree[] = Array.isArray(prev) ? [...(prev as PersistedWorktree[])] : []
    list.push({
      path: wt.path,
      status: 'running',
      agentLabel: wt.agentLabel,
      conversationId
    })
    store.set(key, list)
    return wt.path
  })()

  pendingWorktrees.set(conversationId, task)
  try {
    return await task
  } finally {
    pendingWorktrees.delete(conversationId)
  }
}

const host: RemoteHost = {
  invoke: (channel, args) => callInvokeHandler(channel, args),
  send: (channel, args) => callMessageHandler(channel, args),
  subscribe: (listener) => onBroadcast(listener),
  // D13: a remote session runs in the project open on the desktop and nowhere
  // else. Live roots cover a multi-folder workspace; a worktree outside them is
  // refused, which is the conservative direction. §3.8 narrows it to the one
  // space the request names, so a phone in space A cannot reach B's folders.
  roots: (spaceId) => getSpaceRoots(spaceId),
  // Read here rather than in the gateway, which has no service in scope. Not
  // through `settings:getAll`, which blanks secrets for a device: this value is
  // the desk's own bound and the guard needs it as the desk holds it.
  effortCeiling: () => settingsService.get('chat.effortCeiling'),
  isSpaceLive: (spaceId) => isSpaceLive(spaceId),
  // Every space in the registry, live or not — `space:open`'s whole job is to
  // make one live. `localPath` is null for an ssh entry, which has no local
  // path to open and so bounds nothing.
  knownSpacePaths: () =>
    listSpaceEntries()
      .map((entry) => localPath(entry))
      .filter((at): at is string => at !== null),
  runInSpace: (spaceId, fn) => runInSpace(spaceId, fn),
  // Still every live root: a conversation's worktree is looked up by the
  // records on disk, and which space it belongs to is what the lookup decides,
  // not an input to it. `streamCwd` then confines the result to the request's
  // space through `allowedRoots`.
  worktreeFor: (conversationId) => worktreePathFor(conversationId),
  ensureWorktreeFor: (spaceId, conversationId, agentLabel) =>
    ensureRemoteWorktreeFor(spaceId, conversationId, agentLabel),
  describe: () => {
    const pmRoot = getPmRoot()
    const names = new Map(listSpaceEntries().map((entry) => [entry.id, entry.name]))
    return {
      desktopName: app.getName(),
      appVersion: app.getVersion(),
      projectName: pmRoot ? (pmRoot.split(/[\\/]/).filter(Boolean).pop() ?? null) : null,
      windowOpen: getMainWindow() !== null,
      // Name and id only: what the client needs to address one and to label the
      // picker. Nothing about a space's folders leaves the desktop here — the
      // name comes from the registry (the same source the MCP space tools
      // read), and falls back to the id when the registry has no entry.
      spaces: listLiveSpaces().map((live) => ({
        id: live.id,
        name: names.get(live.id) ?? live.id,
        visible: live.visible
      }))
    }
  }
}

let gateway: RemoteGateway | null = null
let unsubscribe: (() => void) | null = null

/** The gateway, created on first use so nothing starts at import time. */
function instance(): RemoteGateway {
  // The dev server is an allowed origin only in a development build; a
  // packaged desktop should not name one (review).
  if (!gateway) gateway = new RemoteGateway(host, undefined, !app.isPackaged)
  return gateway
}

export function remoteGatewayStatus(): RemoteGatewayStatus {
  const g = instance()
  const { running, port, error } = g.status()
  return {
    running,
    port,
    error,
    devices: g.deviceStore().list(),
    connectedDeviceIds: g.connectedDeviceIds()
  }
}

function notifyStatusChanged(): void {
  broadcast('remote:status', remoteGatewayStatus())
}

/** Bring the gateway in line with settings. Safe to call repeatedly. */
async function reconcile(): Promise<void> {
  const g = instance()
  const enabled = settingsService.get('remote.enabled')
  const port = settingsService.get('remote.port')
  g.pinTailnetUser = settingsService.get('remote.pinTailnetUser')

  if (!enabled) {
    if (g.isRunning()) {
      await g.stop('remote.enabled turned off')
      notifyStatusChanged()
    }
    return
  }
  // A port change restarts: the listener can't be moved in place.
  if (g.isRunning() && g.status().port !== port) {
    await g.stop('port changed')
  }
  if (!g.isRunning()) {
    try {
      await g.start(port)
    } catch (err) {
      // Reported, not thrown: a busy port must not stop the app from starting.
      // The error reaches Settings → Remote through the status broadcast.
      console.error('[remote] could not start gateway', { port, error: String(err) })
    }
    notifyStatusChanged()
  }
}

/** Called once from `src/main/index.ts` after settings have loaded. */
export function initRemoteGateway(): void {
  if (unsubscribe) return
  unsubscribe = settingsService.onChange(() => {
    void reconcile()
  })
  void reconcile()
}

export async function stopRemoteGateway(reason: string): Promise<void> {
  unsubscribe?.()
  unsubscribe = null
  if (gateway) await gateway.stop(reason)
}

// ── Actions the desktop UI takes ───────────────────────────────────────────

export async function startRemotePairing(scope: RemoteScope): Promise<RemotePairingStart> {
  const pending = instance().deviceStore().createPairingCode(scope)
  const host = await tailnetHost()
  return {
    code: pending.code,
    expiresAt: pending.expiresAt,
    pairUrl: host ? pairingUrl(host, pending.code) : null
  }
}

export function cancelRemotePairing(): void {
  instance().deviceStore().cancelPairing()
}

export function revokeRemoteDevice(id: string): boolean {
  const g = instance()
  const removed = g.deviceStore().revoke(id)
  if (removed) {
    // Revoking has to bite now, not at the device's next request.
    g.disconnectDevice(id)
    appendRemoteAudit({ deviceId: id, action: 'revoke' })
    notifyStatusChanged()
  }
  return removed
}

/**
 * "Turn off remote and disconnect everything" — the kill switch (§4).
 *
 * It sets `remote.enabled` to false as well as stopping the server, because
 * stopping alone does not stay stopped: `reconcile()` runs on *any* settings
 * change, so the next unrelated edit would start the gateway again and every
 * phone would reconnect. Writing the setting is also what makes the switch
 * survive a restart.
 *
 * Tokens are deliberately left valid: the switch is "stop now", not "forget my
 * phones", so turning remote back on does not mean pairing everything again.
 * Revoke is the separate, per-device action, and the Settings copy says so.
 */
export async function disconnectAllRemoteDevices(): Promise<void> {
  const g = instance()
  for (const id of g.connectedDeviceIds()) g.disconnectDevice(id)
  await g.stop('disconnect all')
  appendRemoteAudit({ deviceId: '*', action: 'disconnect-all' })
  // Last: this fires onChange → reconcile(), which must find enabled already
  // false and leave the server down.
  settingsService.set('remote.enabled', false)
  notifyStatusChanged()
}
