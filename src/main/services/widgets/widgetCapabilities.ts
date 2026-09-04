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
// Explicitly out of v1: MCP pass-through, fs.project, settings write, layout /
// addPanel, terminal/pty.
// =============================================================================

import { ipcMain, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import {
  type WidgetCallRequest,
  type WidgetCallResult,
  type WidgetCapability
} from '../../../shared/widgets'
import { isAllowedExternalUrl, isSafeWidgetSetting } from '../../../shared/widgetPolicy'
import type { SettingsSchema } from '../../../shared/settings/schema'
import { settingsService } from '../SettingsService'
import { widgetRegistry } from './WidgetRegistryService'
import { isValidWidgetId, resolveWidgetDataPath, widgetDataDir } from './widgetPaths'

const deny: WidgetCallResult = { ok: false, error: 'denied' }

/** Authorize and execute one capability call. Exported for tests. */
export function handleWidgetCall(req: WidgetCallRequest): WidgetCallResult {
  const { widgetId, name } = req
  const args = req.args ?? {}
  if (!isValidWidgetId(widgetId) || !widgetRegistry.has(widgetId)) return deny

  const grants = widgetRegistry.grantsFor(widgetId)
  if (!grants.has(name as WidgetCapability)) return deny

  switch (name as WidgetCapability) {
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
    return { ok: true, data: fs.readFileSync(abs, 'utf-8') }
  } catch {
    return { ok: false, error: 'not found' }
  }
}

function fsWrite(id: string, rel: unknown, textValue: unknown): WidgetCallResult {
  if (typeof rel !== 'string' || typeof textValue !== 'string') return deny
  const abs = resolveWidgetDataPath(id, rel)
  if (!abs) return deny
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, textValue, 'utf-8')
    return { ok: true }
  } catch {
    return { ok: false, error: 'write failed' }
  }
}

function fsList(id: string, rel: unknown): WidgetCallResult {
  const relPath = typeof rel === 'string' && rel.length > 0 ? rel : '.'
  const abs = resolveWidgetDataPath(id, relPath)
  if (!abs) return deny
  try {
    if (!fs.existsSync(widgetDataDir(id))) return { ok: true, data: [] }
    const entries = fs.readdirSync(abs, { withFileTypes: true })
    return {
      ok: true,
      data: entries.map((e) => ({ name: e.name, dir: e.isDirectory() }))
    }
  } catch {
    return { ok: false, error: 'not found' }
  }
}

function settingsGet(key: unknown): WidgetCallResult {
  if (!isSafeWidgetSetting(key)) return deny
  return { ok: true, data: settingsService.get(key as keyof SettingsSchema) }
}

function openExternal(url: unknown): WidgetCallResult {
  if (!isAllowedExternalUrl(url)) return deny
  void shell.openExternal(url)
  return { ok: true }
}

/** Register the `widgets:call` IPC dispatcher. */
export function registerWidgetCapabilityHandlers(): void {
  ipcMain.handle('widgets:call', (_e, req: WidgetCallRequest): WidgetCallResult => {
    try {
      return handleWidgetCall(req)
    } catch {
      return { ok: false, error: 'error' }
    }
  })
}
