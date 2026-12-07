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
//   model.types / query / get / write / subscribe / unsubscribe — only the type
//     ids the manifest lists in `model.read` / `model.write` (W2); writes are
//     schema-validated by ProjectModelService, as the inspector's are
//   select — reads a granted record for the renderer to pin as an `entity` card
//   space  — `{ id, name }` of the widget's space, never a path
//
// Explicitly out: MCP pass-through, fs.project, settings write, layout /
// addPanel, terminal/pty.
// =============================================================================

import { shell, type WebContents } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import {
  type WidgetCallRequest,
  type WidgetCallResult,
  type WidgetCapability
} from '../../../shared/widgets'
import { isAllowedExternalUrl, isSafeWidgetSetting } from '../../../shared/widgetPolicy'
import type { SettingsSchema } from '../../../shared/settings/schema'
import type { ModelQuery, ModelState, RecordRef } from '../../../shared/projectModel'
import type { SpaceId } from '../../../shared/spaces'
import { settingsService } from '../SettingsService'
import { getSpaceWorkspace, getVisibleSpaceId } from '../projectState'
import { listSpaceEntries } from '../../kleron-tools/spaces'
import { projectModelFor } from '../projectModel/registry'
import { trackModelSubscription, untrackModelSubscription } from '../projectModel/subscriptions'
import { widgetRegistry } from './WidgetRegistryService'
import { isValidWidgetId, resolveWidgetDataPath, widgetDataDir } from './widgetPaths'
import { handleIpc } from '../../ipc/typedIpc'

const deny: WidgetCallResult = { ok: false, error: 'denied' }

// Per-file cap for fs.widget. The data jail is for a widget's own state, and
// every byte crosses two IPC hops; a widget that needs more is misusing it.
const MAX_FILE_BYTES = 5 * 1024 * 1024
const tooLarge: WidgetCallResult = { ok: false, error: 'too large' }

/**
 * Authorize and execute one capability call. `sender` is the window that relayed
 * it, which owns any model subscription it takes out. Exported for tests.
 */
export async function handleWidgetCall(
  req: WidgetCallRequest,
  sender?: WebContents
): Promise<WidgetCallResult> {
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
    case 'model.write':
    case 'model.subscribe':
    case 'model.unsubscribe':
    case 'select':
      return modelCall(widgetId, name as WidgetCapability, args, spaceId, sender)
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
  spaceId: SpaceId | undefined,
  sender: WebContents | undefined
): Promise<WidgetCallResult> {
  const { read, write } = widgetRegistry.modelGrantsFor(widgetId)
  // Throws when no open space has a model: reported to the widget below.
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
      const state: ModelState = await service.state()
      return {
        ok: true,
        data: {
          declared: state.declared,
          types: state.types.filter((t) => read.has(t.id) || write.has(t.id))
        }
      }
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
    case 'model.write': {
      const ref = readRef(args.ref)
      if (!ref || !write.has(ref.typeId) || !isRecord(args.patch)) return deny
      const unset = Array.isArray(args.unset)
        ? args.unset.filter((f): f is string => typeof f === 'string')
        : undefined
      // Resolves with the ModelWriteResult either way, so a widget sees the
      // schema issues of a rejected write, as the inspector form does.
      const result = await service.write({
        ref: stamp(ref),
        patch: args.patch,
        ...(unset ? { unset } : {}),
        ...(args.create === true ? { create: true } : {})
      })
      return { ok: true, data: result }
    }
    case 'model.subscribe':
    case 'model.unsubscribe': {
      const typeId = args.typeId
      if (typeof typeId !== 'string' || !read.has(typeId) || !sender) return deny
      if (name === 'model.subscribe') {
        await service.subscribe(typeId)
        trackModelSubscription(sender, service, typeId, widgetId)
      } else if (untrackModelSubscription(sender, service, typeId, widgetId)) {
        service.unsubscribe(typeId)
      }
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

/** Register the `widgets:call` IPC dispatcher. */
export function registerWidgetCapabilityHandlers(): void {
  handleIpc('widgets:call', async (e, req: WidgetCallRequest): Promise<WidgetCallResult> => {
    try {
      return await handleWidgetCall(req, e.sender)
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
