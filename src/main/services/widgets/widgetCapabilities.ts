// =============================================================================
// widgetCapabilities — the main-process capability dispatcher (widgets:call).
// =============================================================================
// Deny-by-default. The renderer only forwards `{ widgetId, name, args }`; main
// authorizes against the widget's grants (WidgetRegistryService.grantsFor) and
// executes. The iframe never gets Node, the app preload, or `window.kleron`.
// See panel-widgets-api-design Q5.
//
// v1 capabilities:
//   fs.read / fs.write / fs.list  — confined to ~/.kleron/widgets/<id>/data/
//   settings.get                  — read-only, allowlisted non-sensitive keys
//   shell.openExternal            — http(s) only
//
// v2 capabilities (apiVersion 2, spec-widget-sdk-inspectors §4.4):
//   model.types / query / get / subscribe / unsubscribe — read-only, and only
//     the built-in types (`kleron.card`, `kleron.doc`) the manifest lists in
//     `model.read` (W2). The renderer tracks subscriptions and forwards changes.
//   select — reads a granted record for the renderer to pin as an `entity` card
//   space  — `{ id, name }` of the widget's space, never a path
//
// v3 capabilities (apiVersion 3, spec-widget-sdk-v3 §3):
//   usage.get / usage.getAll — host-owned provider usage snapshots (no secrets)
//   chat.draft               — validates prompt + optional context cards for
//                              interactive composer handoff in the renderer
//   delegate.run / await / status / cancel — bounded, strictly read-only
//                              delegate jobs scoped to the widget's space and
//                              attributed to `widget:<id>`
//   backend.call / status    — host-relayed stdio JSON-RPC bridge to an approved
//                              companion process (WidgetBackendManager)
//
// Explicitly out: MCP pass-through, fs.project, settings write, layout /
// addPanel, terminal/pty.
// =============================================================================

import { shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import {
  WIDGET_DELEGATE_TASK_CLASSES,
  WIDGET_DELEGATE_TIERS,
  type WidgetCallRequest,
  type WidgetCallResult,
  type WidgetCapability,
  type WidgetContextCardPayload,
  type WidgetDelegateMaxTier,
  type WidgetDelegateResult,
  type WidgetDelegateStatus,
  type WidgetDelegateTaskClass
} from '../../../shared/widgets'
import {
  clampWidgetDelegateTier,
  isAllowedExternalUrl,
  isSafeWidgetSetting,
  validateWidgetContextCardPayload
} from '../../../shared/widgetPolicy'
import { isAgentBrand, type AgentBrand } from '../../../shared/adapters/types'
import type { ProviderUsageSnapshot } from '../../../shared/providerUsage'
import type { SettingsSchema } from '../../../shared/settings/schema'
import type { ModelQuery, RecordRef } from '../../../shared/projectModel'
import type { SpaceId } from '../../../shared/spaces'
import { widgetTaskOwner, type StreamEvent } from '../../../shared/streamEvents'
import { settingsService } from '../SettingsService'
import { getSpacePmRoot, getSpaceWorkspace, getVisibleSpaceId } from '../projectState'
import { broadcast } from '../windowBroadcast'
import { listSpaceEntries } from '../../kleron-tools/spaces'
import { projectModelFor } from '../projectModel/registry'
import { secretsReady } from '../secretsHost'
import { getProviderUsageService } from '../usage/providerUsageHost'
import { delegateJobService, resolveDelegateModel } from '../delegate'
import {
  isAwaitTimeout,
  type DelegateCancelOutcome,
  type DelegateJobSnapshot
} from '../delegate/DelegateJobService'
import { widgetRegistry } from './WidgetRegistryService'
import { widgetBackendManager } from './WidgetBackendManager'
import { isValidWidgetId, resolveWidgetDataPath, widgetDataDir } from './widgetPaths'
import { handleIpc } from '../../ipc/typedIpc'

const deny: WidgetCallResult = { ok: false, error: 'denied' }

// Per-file cap for fs.widget. The data jail is for a widget's own state, and
// every byte crosses two IPC hops; a widget that needs more is misusing it.
const MAX_FILE_BYTES = 5 * 1024 * 1024
const tooLarge: WidgetCallResult = { ok: false, error: 'too large' }

/** Authorize and execute one capability call. Exported for tests. */
export async function handleWidgetCall(req: WidgetCallRequest): Promise<WidgetCallResult> {
  const { widgetId, name } = req
  const args = req.args ?? {}
  // verify: a project widget whose folder changed since it was trusted is
  // revoked here and granted nothing (W4).
  if (!isValidWidgetId(widgetId) || !widgetRegistry.verify(widgetId)) return deny

  const grants = widgetRegistry.grantsFor(widgetId)
  if (!grants.has(name as WidgetCapability)) return deny

  // A project widget belongs to its own space: its calls are scoped there,
  // whichever space the renderer shows.
  const spaceId = widgetRegistry.projectOf(widgetId)?.spaceId ?? req.spaceId

  switch (name as WidgetCapability) {
    case 'model.types':
    case 'model.query':
    case 'model.get':
    case 'model.subscribe':
    case 'model.unsubscribe':
    case 'select':
      return modelCall(widgetId, name as WidgetCapability, args, spaceId)
    case 'space':
      return spaceInfo(spaceId)
    case 'fs.read':
      return fsRead(widgetId, args.path)
    case 'fs.write':
      return fsWrite(widgetId, args.path, args.text)
    case 'fs.list':
      return fsList(widgetId, args.path)
    case 'settings.get':
      return settingsGet(args.key)
    case 'shell.openExternal':
      return openExternal(args.url)
    case 'usage.get':
      return usageGet(args.brand)
    case 'usage.getAll':
      return usageGetAll()
    case 'chat.draft':
      return chatDraft(args, spaceId)
    case 'delegate.run':
      return delegateRun(widgetId, args, spaceId)
    case 'delegate.await':
      return delegateAwait(widgetId, args)
    case 'delegate.status':
      return delegateStatus(widgetId, args)
    case 'delegate.cancel':
      return delegateCancel(widgetId, args)
    case 'backend.call':
      return backendCall(widgetId, args)
    case 'backend.status':
      return backendStatus(widgetId)
    default:
      return { ok: false, error: 'unknown' }
  }
}

function fsRead(id: string, rel: unknown): WidgetCallResult {
  if (typeof rel !== 'string') return deny
  const abs = resolveWidgetDataPath(id, rel)
  if (!abs) return deny
  try {
    if (fs.statSync(abs).size > MAX_FILE_BYTES) return tooLarge
    return { ok: true, data: fs.readFileSync(abs, 'utf-8') }
  } catch {
    // surfaced: returned to the widget as ok:false 'not found'
    return { ok: false, error: 'not found' }
  }
}

function fsWrite(id: string, rel: unknown, textValue: unknown): WidgetCallResult {
  if (typeof rel !== 'string' || typeof textValue !== 'string') return deny
  if (Buffer.byteLength(textValue, 'utf-8') > MAX_FILE_BYTES) return tooLarge
  const abs = resolveWidgetDataPath(id, rel)
  if (!abs) return deny
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, textValue, 'utf-8')
    return { ok: true }
  } catch {
    // surfaced: returned to the widget as ok:false 'write failed'
    return { ok: false, error: 'write failed' }
  }
}

// Entries fs.list returns at most. Past it the result is cut short and flagged
// `truncated`; the directory is read only as far as the cap.
export const MAX_LIST_ENTRIES = 1000

function fsList(id: string, rel: unknown): WidgetCallResult {
  const relPath = typeof rel === 'string' && rel.length > 0 ? rel : '.'
  const abs = resolveWidgetDataPath(id, relPath)
  if (!abs) return deny
  if (!fs.existsSync(widgetDataDir(id))) return { ok: true, data: [] }
  let dir: fs.Dir
  try {
    dir = fs.opendirSync(abs)
  } catch {
    // surfaced: returned to the widget as ok:false 'not found'
    return { ok: false, error: 'not found' }
  }
  try {
    const data: { name: string; dir: boolean }[] = []
    let entry: fs.Dirent | null
    while ((entry = dir.readSync()) !== null) {
      if (data.length === MAX_LIST_ENTRIES) return { ok: true, data, truncated: true }
      data.push({ name: entry.name, dir: entry.isDirectory() })
    }
    return { ok: true, data }
  } catch {
    // surfaced: returned to the widget as ok:false 'not found'
    return { ok: false, error: 'not found' }
  } finally {
    dir.closeSync()
  }
}

function settingsGet(key: unknown): WidgetCallResult {
  if (!isSafeWidgetSetting(key)) return deny
  return { ok: true, data: settingsService.get(key as keyof SettingsSchema) }
}

function openExternal(url: unknown): WidgetCallResult {
  if (!isAllowedExternalUrl(url)) return deny
  shell.openExternal(url).catch((err) => console.warn('[widgets] openExternal failed:', err))
  return { ok: true }
}

// =============================================================================
// Project model (v2)
// =============================================================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A `{ typeId, recordId }` from the widget. Its space is never the widget's to pick. */
function readRef(value: unknown): { typeId: string; recordId: string } | null {
  if (!isRecord(value)) return null
  const { typeId, recordId } = value
  if (typeof typeId !== 'string' || typeof recordId !== 'string' || !recordId) return null
  return { typeId, recordId }
}

/** The query fields a widget may set; anything else is dropped. */
function readQuery(value: unknown): ModelQuery | null {
  if (!isRecord(value) || typeof value.typeId !== 'string') return null
  const q: ModelQuery = { typeId: value.typeId }
  if (isRecord(value.filter)) q.filter = value.filter
  if (typeof value.search === 'string') q.search = value.search
  if (Array.isArray(value.sort)) {
    q.sort = value.sort
      .filter((s): s is Record<string, unknown> => isRecord(s) && typeof s.field === 'string')
      .map((s) => ({ field: s.field as string, dir: s.dir === 'desc' ? 'desc' : 'asc' }))
  }
  if (typeof value.limit === 'number') q.limit = value.limit
  if (typeof value.cursor === 'string') q.cursor = value.cursor
  return q
}

async function modelCall(
  widgetId: string,
  name: WidgetCapability,
  args: Record<string, unknown>,
  spaceId: SpaceId | undefined
): Promise<WidgetCallResult> {
  const read = widgetRegistry.modelGrantsFor(widgetId)
  // Throws when no open space serves a model: reported to the widget below.
  let model: ReturnType<typeof projectModelFor>
  try {
    model = projectModelFor(spaceId)
  } catch (err) {
    // surfaced: returned to the widget as ok:false with the reason
    return { ok: false, error: (err as Error).message }
  }
  const { service } = model
  const stamp = (ref: { typeId: string; recordId: string }): RecordRef => ({
    ...ref,
    spaceId: model.spaceId
  })

  switch (name) {
    case 'model.types': {
      const { types } = await service.state()
      return { ok: true, data: { types: types.filter((t) => read.has(t.id)) } }
    }
    case 'model.query': {
      const q = readQuery(args.query)
      if (!q || !read.has(q.typeId)) return deny
      return { ok: true, data: await service.query(q, model.spaceId) }
    }
    case 'model.get': {
      const ref = readRef(args.ref)
      if (!ref || !read.has(ref.typeId)) return deny
      return { ok: true, data: await service.get(stamp(ref)) }
    }
    // Changes reach every window; the renderer forwards them to the frames
    // that subscribed. Main only checks the grant.
    case 'model.subscribe':
    case 'model.unsubscribe': {
      const typeId = args.typeId
      if (typeof typeId !== 'string' || !read.has(typeId)) return deny
      return { ok: true }
    }
    case 'select': {
      const ref = readRef(args.ref)
      if (!ref || !read.has(ref.typeId)) return deny
      const record = await service.get(stamp(ref))
      if (!record) return { ok: false, error: 'not found' }
      const type = (await service.state()).types.find((t) => t.id === ref.typeId)
      return {
        ok: true,
        data: { record, type: { id: ref.typeId, label: type?.label ?? ref.typeId } }
      }
    }
    default:
      return { ok: false, error: 'unknown' }
  }
}

/**
 * `kleron.space`: the space's id and the name the user knows it by (its
 * registry entry; the workspace name for a space not registered), never its path.
 */
function spaceInfo(spaceId: SpaceId | undefined): WidgetCallResult {
  const id = spaceId || getVisibleSpaceId()
  const workspace = id ? getSpaceWorkspace(id) : null
  if (!id || !workspace) return { ok: true, data: null }
  const name = listSpaceEntries().find((e) => e.id === id)?.name ?? workspace.name
  return { ok: true, data: { id, name } }
}

// =============================================================================
// Host agent capabilities (v3, WS55-2)
// =============================================================================

const MAX_CHAT_DRAFT_CHARS = 100_000
const MAX_CHAT_DRAFT_CARDS = 20

async function usageGet(brand: unknown): Promise<WidgetCallResult> {
  if (!isAgentBrand(brand)) return { ok: false, error: 'invalid brand' }
  await secretsReady()
  const snapshot = await getProviderUsageService().get(brand)
  return { ok: true, data: snapshot }
}

async function usageGetAll(): Promise<WidgetCallResult> {
  await secretsReady()
  const snapshots = getProviderUsageService().getAll()
  const byBrand: Partial<Record<AgentBrand, ProviderUsageSnapshot>> = {}
  for (const snapshot of snapshots) byBrand[snapshot.brand] = snapshot
  return { ok: true, data: byBrand }
}

function chatDraft(args: Record<string, unknown>, spaceId: SpaceId | undefined): WidgetCallResult {
  if (typeof args.prompt !== 'string') return { ok: false, error: 'invalid payload' }
  if (args.prompt.length > MAX_CHAT_DRAFT_CHARS) return tooLarge

  let contextCards: WidgetContextCardPayload[] = []
  if (args.contextCards !== undefined) {
    if (!Array.isArray(args.contextCards) || args.contextCards.length > MAX_CHAT_DRAFT_CARDS) {
      return { ok: false, error: 'invalid contextCards' }
    }
    const validated: WidgetContextCardPayload[] = []
    for (const raw of args.contextCards) {
      const card = validateWidgetContextCardPayload(raw)
      if (!card) return { ok: false, error: 'invalid contextCards' }
      validated.push(card)
    }
    contextCards = validated
  }

  return {
    ok: true,
    data: {
      prompt: args.prompt,
      contextCards,
      spaceId: spaceId ?? getVisibleSpaceId() ?? null
    }
  }
}

// =============================================================================
// Bounded read-only delegate capability (v3, WS55-3)
// =============================================================================

const MAX_DELEGATE_PROMPT_CHARS = 100_000
export const DEFAULT_WIDGET_DELEGATE_TIMEOUT_SECONDS = 60
export const MAX_WIDGET_DELEGATE_TIMEOUT_SECONDS = 120
export const WIDGET_DELEGATE_MAX_CONCURRENT = 2
export const WIDGET_DELEGATE_RATE_LIMIT = 10
export const WIDGET_DELEGATE_RATE_WINDOW_MS = 60_000

const DELEGATE_TASK_CLASS_SET = new Set<string>(WIDGET_DELEGATE_TASK_CLASSES)

/** Sliding-window start timestamps per widget id for rate limiting. */
const delegateRateTimestamps = new Map<string, number[]>()
/** In-flight `resolveDelegateModel` calls per widget id, counted toward concurrency. */
const delegateStarting = new Map<string, number>()

/** Reset per-widget delegate quota counters (exported for tests). */
export function resetWidgetDelegateQuotas(): void {
  delegateRateTimestamps.clear()
  delegateStarting.clear()
}

function isWidgetDisabled(widgetId: string): boolean {
  const enabledMap = settingsService.get('widgets.enabled')
  return isRecord(enabledMap) && enabledMap[widgetId] === false
}

function activeWidgetJobCount(owner: string): number {
  const list = delegateJobService.status(owner)
  if (!Array.isArray(list)) return 0
  return list.filter((j) => j.status === 'queued' || j.status === 'running').length
}

function tierWithinCap(tier: string, cap: WidgetDelegateMaxTier): boolean {
  const idx = WIDGET_DELEGATE_TIERS.indexOf(tier as WidgetDelegateMaxTier)
  const capIdx = WIDGET_DELEGATE_TIERS.indexOf(cap)
  return idx >= 0 && idx <= capIdx
}

async function delegateRun(
  widgetId: string,
  args: Record<string, unknown>,
  spaceId: SpaceId | undefined
): Promise<WidgetCallResult> {
  const manifest = widgetRegistry.get(widgetId)
  const perm = manifest?.permissions?.['delegate.run']
  if (!perm || (perm as { readOnly?: unknown }).readOnly === false) return deny
  if (isWidgetDisabled(widgetId)) return deny

  if (typeof args.prompt !== 'string' || args.prompt.trim().length === 0) {
    return { ok: false, error: 'invalid prompt' }
  }
  if (args.prompt.length > MAX_DELEGATE_PROMPT_CHARS) return tooLarge

  let taskClass: WidgetDelegateTaskClass | undefined
  if (args.taskClass !== undefined) {
    if (typeof args.taskClass !== 'string' || !DELEGATE_TASK_CLASS_SET.has(args.taskClass)) {
      return { ok: false, error: 'invalid taskClass' }
    }
    taskClass = args.taskClass as WidgetDelegateTaskClass
  }

  const maxTier = clampWidgetDelegateTier(
    args.maxTier,
    perm.maxTier,
    settingsService.get('widgets.delegateMaxTier')
  )
  if (!maxTier) return { ok: false, error: 'invalid maxTier' }

  let timeoutSeconds = DEFAULT_WIDGET_DELEGATE_TIMEOUT_SECONDS
  if (args.timeoutSeconds !== undefined) {
    if (
      typeof args.timeoutSeconds !== 'number' ||
      !Number.isFinite(args.timeoutSeconds) ||
      args.timeoutSeconds <= 0
    ) {
      return { ok: false, error: 'invalid timeoutSeconds' }
    }
    timeoutSeconds = Math.min(
      Math.max(1, Math.round(args.timeoutSeconds)),
      MAX_WIDGET_DELEGATE_TIMEOUT_SECONDS
    )
  }

  const owner = widgetTaskOwner(widgetId)
  const active = activeWidgetJobCount(owner) + (delegateStarting.get(widgetId) ?? 0)
  if (active >= WIDGET_DELEGATE_MAX_CONCURRENT) {
    console.warn('[widgets] delegate job denied by quota', {
      widgetId,
      reason: 'concurrency_limit',
      active,
      limit: WIDGET_DELEGATE_MAX_CONCURRENT
    })
    return { ok: false, error: 'concurrency_limit' }
  }

  const now = Date.now()
  const recent = (delegateRateTimestamps.get(widgetId) ?? []).filter(
    (ts) => now - ts < WIDGET_DELEGATE_RATE_WINDOW_MS
  )
  if (recent.length >= WIDGET_DELEGATE_RATE_LIMIT) {
    delegateRateTimestamps.set(widgetId, recent)
    console.warn('[widgets] delegate job denied by quota', {
      widgetId,
      reason: 'rate_limited',
      count: recent.length,
      limit: WIDGET_DELEGATE_RATE_LIMIT,
      windowMs: WIDGET_DELEGATE_RATE_WINDOW_MS
    })
    return { ok: false, error: 'rate_limited' }
  }
  recent.push(now)
  delegateRateTimestamps.set(widgetId, recent)

  delegateStarting.set(widgetId, (delegateStarting.get(widgetId) ?? 0) + 1)
  try {
    const resolvedSpaceId = spaceId ?? getVisibleSpaceId() ?? undefined
    const pmRoot = resolvedSpaceId ? (getSpacePmRoot(resolvedSpaceId) ?? undefined) : undefined
    const roots = pmRoot ? { cwd: pmRoot, projectRoot: pmRoot } : {}

    let resolved: Awaited<ReturnType<typeof resolveDelegateModel>>
    try {
      resolved = await resolveDelegateModel({
        prompt: args.prompt,
        hints: {
          maxTier,
          ...(taskClass && { taskClass })
        },
        conversationId: owner,
        ...roots
      })
    } catch (err) {
      // surfaced: returned to the widget as ok:false with the reason
      console.warn('[widgets] delegate model resolution failed', { widgetId, maxTier }, err)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    if (!resolved) {
      return { ok: false, error: 'no delegate model configured' }
    }

    // Re-check trust and enabled state after async model resolution.
    if (!widgetRegistry.verify(widgetId) || isWidgetDisabled(widgetId)) return deny

    // Defense-in-depth: never escalate past the clamped maxTier.
    const escalation =
      resolved.escalation && tierWithinCap(resolved.escalation.tier, maxTier)
        ? resolved.escalation
        : undefined

    const jobId = delegateJobService.start({
      conversationId: owner,
      emit: (partial) => {
        const event: StreamEvent = { ...partial, agentId: owner, timestamp: Date.now() }
        broadcast('parser:event', [event])
      },
      model: resolved.id,
      prompt: args.prompt,
      timeoutSeconds,
      source: resolved.source,
      disallowBash: true,
      ...roots,
      ...(taskClass && { taskClass }),
      ...(resolved.route && { route: resolved.route }),
      ...(escalation && { escalation })
    })
    console.info('[widgets] delegate job started', {
      widgetId,
      jobId,
      model: resolved.id,
      maxTier,
      spaceId: resolvedSpaceId ?? null
    })
    return { ok: true, data: { jobId } }
  } finally {
    const remaining = (delegateStarting.get(widgetId) ?? 1) - 1
    if (remaining <= 0) delegateStarting.delete(widgetId)
    else delegateStarting.set(widgetId, remaining)
  }
}

async function delegateAwait(
  widgetId: string,
  args: Record<string, unknown>
): Promise<WidgetCallResult> {
  if (isWidgetDisabled(widgetId)) return deny
  if (typeof args.jobId !== 'string' || args.jobId.length === 0) {
    return { ok: false, error: 'invalid jobId' }
  }
  const waitSeconds = MAX_WIDGET_DELEGATE_TIMEOUT_SECONDS + 5
  const result = await delegateJobService.await(widgetTaskOwner(widgetId), args.jobId, waitSeconds)
  if (!result) return { ok: false, error: 'not found' }

  if (isAwaitTimeout(result)) {
    const payload: WidgetDelegateResult = {
      jobId: args.jobId,
      success: false,
      result: '',
      model: result.model,
      durationMs: result.durationMs,
      error: result.error,
      stillRunning: true,
      status: result.status
    }
    return { ok: true, data: payload }
  }

  const payload: WidgetDelegateResult = {
    jobId: args.jobId,
    success: result.success,
    result: result.text,
    model: result.model,
    durationMs: result.durationMs,
    ...(result.inputTokens !== undefined && { inputTokens: result.inputTokens }),
    ...(result.outputTokens !== undefined && { outputTokens: result.outputTokens }),
    ...(result.costUsd !== undefined && { costUsd: result.costUsd }),
    ...(result.error !== undefined && { error: result.error })
  }
  return { ok: true, data: payload }
}

function delegateStatus(widgetId: string, args: Record<string, unknown>): WidgetCallResult {
  if (isWidgetDisabled(widgetId)) return deny
  if (args.jobId !== undefined && (typeof args.jobId !== 'string' || args.jobId.length === 0)) {
    return { ok: false, error: 'invalid jobId' }
  }
  const owner = widgetTaskOwner(widgetId)
  const raw = delegateJobService.status(owner, args.jobId as string | undefined)
  let list: DelegateJobSnapshot[]
  if (args.jobId !== undefined) {
    list = raw && !Array.isArray(raw) ? [raw] : []
  } else {
    list = Array.isArray(raw) ? raw : []
  }
  return { ok: true, data: list satisfies WidgetDelegateStatus[] }
}

function delegateCancel(widgetId: string, args: Record<string, unknown>): WidgetCallResult {
  if (isWidgetDisabled(widgetId)) return deny
  if (typeof args.jobId !== 'string' || args.jobId.length === 0) {
    return { ok: false, error: 'invalid jobId' }
  }
  const cancelled = delegateJobService.cancel(widgetTaskOwner(widgetId), args.jobId)
  if (!cancelled) return { ok: false, error: 'not found' }
  console.info('[widgets] delegate job cancelled', { widgetId, jobId: args.jobId })
  return { ok: true }
}

// =============================================================================
// Companion backend JSON-RPC bridge (v3, WS55-6)
// =============================================================================

async function backendCall(
  widgetId: string,
  args: Record<string, unknown>
): Promise<WidgetCallResult> {
  if (typeof args.method !== 'string' || args.method.length === 0) {
    return { ok: false, error: 'invalid method' }
  }
  if (args.args !== undefined && !isRecord(args.args)) {
    return { ok: false, error: 'invalid args' }
  }
  let timeoutMs: number | undefined
  if (args.timeoutMs !== undefined) {
    if (
      typeof args.timeoutMs !== 'number' ||
      !Number.isFinite(args.timeoutMs) ||
      args.timeoutMs <= 0
    ) {
      return { ok: false, error: 'invalid timeoutMs' }
    }
    timeoutMs = args.timeoutMs
  }

  try {
    const data = await widgetBackendManager.call(
      widgetId,
      args.method,
      args.args as Record<string, unknown> | undefined,
      timeoutMs
    )
    return { ok: true, data }
  } catch (err) {
    // surfaced: returned to the widget as ok:false with the reason
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function backendStatus(widgetId: string): WidgetCallResult {
  if (!widgetRegistry.backendFor(widgetId)) return deny
  return { ok: true, data: widgetBackendManager.status(widgetId) }
}

/**
 * Cancel all active delegate jobs owned by `widget:<widgetId>` immediately when
 * the widget is disabled, unloaded, or revoked.
 */
export function cancelWidgetDelegateJobs(
  widgetId: string,
  reason: 'revoked' | 'disabled' | 'unloaded'
): DelegateCancelOutcome {
  const outcome = delegateJobService.cancelAll(widgetTaskOwner(widgetId), 'all')
  if (outcome.cancelled.length > 0) {
    console.info('[widgets] cancelled widget delegate jobs', {
      widgetId,
      reason,
      jobIds: outcome.cancelled
    })
  }
  return outcome
}

// Cancel active delegate jobs whenever a widget is revoked or unloaded.
widgetRegistry.addRevokedListener((id) => cancelWidgetDelegateJobs(id, 'revoked'))
widgetRegistry.addUnloadedListener((id) => cancelWidgetDelegateJobs(id, 'unloaded'))

let disableWatcherInstalled = false
let lastDisabledWidgets = new Set<string>()

function installWidgetDisableWatcher(): void {
  if (disableWatcherInstalled || typeof settingsService.onChange !== 'function') return
  disableWatcherInstalled = true
  const initial = settingsService.get('widgets.enabled')
  if (isRecord(initial)) {
    lastDisabledWidgets = new Set(
      Object.entries(initial)
        .filter(([, enabled]) => enabled === false)
        .map(([id]) => id)
    )
  }
  settingsService.onChange((next) => {
    const map = next['widgets.enabled']
    const nextDisabled = new Set<string>()
    if (isRecord(map)) {
      for (const [id, enabled] of Object.entries(map)) {
        if (enabled === false) nextDisabled.add(id)
      }
    }
    for (const id of nextDisabled) {
      if (!lastDisabledWidgets.has(id)) cancelWidgetDelegateJobs(id, 'disabled')
    }
    lastDisabledWidgets = nextDisabled
  })
}

/** Register the `widgets:call` IPC dispatcher. */
export function registerWidgetCapabilityHandlers(): void {
  installWidgetDisableWatcher()
  handleIpc('widgets:call', async (_e, req: WidgetCallRequest): Promise<WidgetCallResult> => {
    try {
      return await handleWidgetCall(req)
    } catch (err) {
      console.warn(
        '[widgets:call] capability handler threw',
        { widgetId: req?.widgetId, name: req?.name },
        err
      )
      return { ok: false, error: 'error' }
    }
  })
}
