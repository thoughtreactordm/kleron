import { reactive, type Ref } from 'vue'
import type { DockviewApi } from 'dockview-core'
import { dockviewApi, useLayoutStore } from '@renderer/stores/layout'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import { createProjectRecents } from '@renderer/composables/useProjectRecents'
import { panelKind } from '@shared/panelId'

/**
 * Media panel routing (WS9-3).
 *
 * A multi-instance panel: each opened media file gets its own dockview tab
 * (filename + media icon), and re-opening the same file activates the existing
 * tab. Files are read as raw bytes over IPC and held as in-memory blob URLs —
 * format support is bounded by Electron/Chromium codecs, so playback failures
 * degrade to a graceful message in the panel rather than a blank pane.
 *
 * A panel spawned empty (picker "New Media", or restored without a `path`)
 * offers recent media and accepts an Explorer drop; the next Explorer open
 * fills it in place rather than spawning another tab (WS9-14).
 */

export type MediaKind = 'image' | 'audio' | 'video'

export interface MediaEntry {
  /** Resolved absolute path of the media file. */
  path: string
  /** Display name (basename) shown in the tab. */
  name: string
  kind: MediaKind
  /** Object URL for the in-memory blob, or null when the file couldn't be read. */
  url: string | null
  /** Read-time error (missing file / outside project), if any. */
  error: string | null
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'ico'])
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'oga', 'flac', 'aac', 'm4a', 'opus', 'weba'])
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mkv', 'mov', 'm4v', 'ogv', 'avi'])

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  ico: 'image/x-icon',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  m4a: 'audio/mp4',
  opus: 'audio/ogg',
  weba: 'audio/webm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  ogv: 'video/ogg',
  avi: 'video/x-msvideo'
}

/** instanceId → loaded media entry. Module-scoped so opener and panel share it. */
const entries = reactive(new Map<string, MediaEntry>())

/** Absolute paths the media panels have shown, per project, newest first. */
const mediaRecents = createProjectRecents('kleron-media-recents', 20)

export function useMediaRecents(): Ref<string[]> {
  return mediaRecents.use()
}

/** Classify a file extension as image/audio/video, or null if not media. */
export function mediaKindForExt(ext: string): MediaKind | null {
  const e = ext.toLowerCase()
  if (IMAGE_EXTS.has(e)) return 'image'
  if (AUDIO_EXTS.has(e)) return 'audio'
  if (VIDEO_EXTS.has(e)) return 'video'
  return null
}

/** True when `filepath` is a media file the panel can attempt to display. */
export function isMediaPath(filepath: string): boolean {
  return mediaKindForExt(filepath.split('.').pop() ?? '') !== null
}

export function getMediaEntry(instanceId: string): MediaEntry | undefined {
  return entries.get(instanceId)
}

function basename(p: string): string {
  return (
    p
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? p
  )
}

/**
 * Tab label: keep the extension visible by truncating the stem rather than
 * letting CSS ellipsis clip the end. `super_long_ass_file_name.jpg` →
 * `super_long_ass_file_na….jpg`.
 */
function mediaTabLabel(name: string): string {
  const MAX = 26
  if (name.length <= MAX) return name
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot) : ''
  const stem = dot > 0 ? name.slice(0, dot) : name
  const keep = Math.max(1, MAX - ext.length - 1)
  return `${stem.slice(0, keep)}…${ext}`
}

/**
 * Read `resolved` into a fresh blob URL. Returns null for non-media paths; a
 * read failure comes back as an entry carrying `error` rather than a throw.
 */
async function readMedia(resolved: string): Promise<MediaEntry | null> {
  const ext = resolved.split('.').pop()?.toLowerCase() ?? ''
  const kind = mediaKindForExt(ext)
  if (!kind) return null

  let url: string | null = null
  let error: string | null = null
  try {
    const bytes = await window.api.fsReadFileBytes(resolved)
    url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[ext] ?? '' }))
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to read file'
  }
  return { path: resolved, name: basename(resolved), kind, url, error }
}

/** Store `entry` under `instanceId`, revoking any URL that instance held. */
function commit(instanceId: string, entry: MediaEntry): void {
  const prev = entries.get(instanceId)
  if (prev?.url) URL.revokeObjectURL(prev.url)
  entries.set(instanceId, entry)
}

async function loadInto(instanceId: string, resolved: string): Promise<void> {
  const entry = await readMedia(resolved)
  if (entry) commit(instanceId, entry)
}

/** The instance already showing `resolved`, if any. */
function instanceShowing(resolved: string): string | null {
  for (const [id, entry] of entries) {
    if (entry.path === resolved) return id
  }
  return null
}

/**
 * Media panels with nothing bound — no live entry and no persisted `path` a
 * restore would still hydrate. Most recently active first, so the active one
 * wins when there are several.
 */
function emptyInstances(api: DockviewApi): string[] {
  const mru = useLayoutStore().panelMru
  const rank = (id: string): number => {
    const i = mru.indexOf(id)
    return i === -1 ? Number.MAX_SAFE_INTEGER : i
  }
  return api.panels
    .filter(
      (p) => panelKind(p.id) === 'media' && !entries.has(p.id) && typeof p.params?.path !== 'string'
    )
    .map((p) => p.id)
    .sort((a, b) => rank(a) - rank(b))
}

/**
 * Load `resolved` into an existing panel and bind it there: title, persisted
 * `path` (so layout restore rehydrates it) and focus. With `forgetOnError` a
 * read failure leaves the panel as it was and drops the path from recents —
 * the empty state's rows must not turn into error screens.
 */
async function fillInstance(
  instanceId: string,
  resolved: string,
  forgetOnError: boolean
): Promise<boolean> {
  const panel = dockviewApi.value?.getPanel(instanceId)
  if (!panel) return false
  const entry = await readMedia(resolved)
  if (!entry) return false
  if (entry.error && forgetOnError) {
    mediaRecents.forget(resolved)
    return false
  }
  commit(instanceId, entry)
  panel.api.updateParameters({ ...(panel.params ?? {}), path: resolved })
  panel.api.setTitle(mediaTabLabel(entry.name))
  panel.api.setActive()
  if (!entry.error) mediaRecents.record(resolved)
  return true
}

/**
 * Open `filepath` in a specific media panel — the empty state's rows and drops
 * onto the panel. A file already showing in another panel is focused there
 * instead of being opened twice. Resolves false when nothing was opened.
 */
export async function openMediaIn(
  instanceId: string,
  filepath: string,
  opts?: { forgetOnError?: boolean }
): Promise<boolean> {
  const api = dockviewApi.value
  if (!api) return false
  const resolved = resolveProjectFilePath(filepath, useAppStore().currentProject?.path)
  if (!isMediaPath(resolved)) return false

  const showing = instanceShowing(resolved)
  if (showing === instanceId) return true
  if (showing) {
    api.getPanel(showing)?.api.setActive()
    return true
  }
  return fillInstance(instanceId, resolved, opts?.forgetOnError ?? false)
}

/**
 * Hydrate a panel restored from a persisted layout. MediaPanel calls this on
 * mount when its instance has no live entry but carries a `path` param.
 */
export async function ensureMediaLoaded(instanceId: string, path: string): Promise<void> {
  if (entries.has(instanceId)) return
  await loadInto(instanceId, path)
}

/** Tear down a media instance — revokes its object URL and drops the entry. */
export function disposeMediaInstance(instanceId: string): void {
  const entry = entries.get(instanceId)
  if (entry?.url) URL.revokeObjectURL(entry.url)
  entries.delete(instanceId)
}

export interface OpenMediaDataUriOptions {
  /** Stable virtual key used to reuse an existing tab for the same preview. */
  key: string
  /** Display title shown in the Media panel tab and header. */
  title: string
  /** Base64 data URI (e.g. `data:image/jpeg;base64,...`). */
  dataUri: string
  kind?: MediaKind
}

function dataUriToBlob(dataUri: string): Blob | null {
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUri)
  if (!match) return null
  try {
    const binary = atob(match[2])
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    return new Blob([bytes], { type: match[1] })
  } catch {
    return null
  }
}

export function useMediaPanel(): {
  openMedia: (filepath: string) => Promise<void>
  openMediaDataUri: (opts: OpenMediaDataUriOptions) => boolean
} {
  const appStore = useAppStore()
  const layout = useLayoutStore()
  const settingsStore = useSettingsStore()

  function openMediaDataUri(opts: OpenMediaDataUriOptions): boolean {
    if (settingsStore.get('panels.enabled.media') === false) return false
    const api = dockviewApi.value
    if (!api) return false

    const blob = dataUriToBlob(opts.dataUri)
    if (!blob) return false
    const url = URL.createObjectURL(blob)
    const entry: MediaEntry = {
      path: opts.key,
      name: opts.title,
      kind: opts.kind ?? 'image',
      url,
      error: null
    }

    // Reuse an existing tab showing the same transient key.
    const showing = instanceShowing(opts.key)
    if (showing) {
      commit(showing, entry)
      const panel = api.getPanel(showing)
      panel?.api.setTitle(mediaTabLabel(opts.title))
      panel?.api.setActive()
      return true
    }

    // Fill an empty media panel without binding a persisted `path` param so
    // layout restore never tries to read a virtual key from disk.
    const empty = emptyInstances(api)[0]
    if (empty) {
      commit(empty, entry)
      const panel = api.getPanel(empty)
      panel?.api.setTitle(mediaTabLabel(opts.title))
      panel?.api.setActive()
      return true
    }

    const instanceId = layout.addInstancePanel('media', {
      title: mediaTabLabel(opts.title),
      extraParams: {}
    })
    if (!instanceId) {
      URL.revokeObjectURL(url)
      return false
    }
    commit(instanceId, entry)
    api.getPanel(instanceId)?.api.setActive()
    return true
  }

  async function openMedia(filepath: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return

    const resolved = resolveProjectFilePath(filepath, appStore.currentProject?.path)
    if (!isMediaPath(resolved)) return

    // Reuse an existing tab for the same file.
    const showing = instanceShowing(resolved)
    if (showing) {
      api.getPanel(showing)?.api.setActive()
      return
    }

    // Fill an empty panel before spawning another tab.
    const empty = emptyInstances(api)[0]
    if (empty) {
      await fillInstance(empty, resolved, false)
      return
    }

    // Same spawn path as the picker's "New Media", so both agree on id
    // numbering and params (`instanceId`, plus `path` here).
    const instanceId = layout.addInstancePanel('media', {
      title: mediaTabLabel(basename(resolved)),
      extraParams: { path: resolved }
    })
    if (!instanceId) return
    await loadInto(instanceId, resolved)
    if (!entries.get(instanceId)?.error) mediaRecents.record(resolved)
    api.getPanel(instanceId)?.api.setActive()
  }

  return { openMedia, openMediaDataUri }
}
