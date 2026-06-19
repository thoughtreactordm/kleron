import { reactive } from 'vue'
import { dockviewApi } from '@renderer/stores/layout'
import { useAppStore } from '@renderer/stores/app'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'

/**
 * Media panel routing (WS9-3).
 *
 * A multi-instance panel: each opened media file gets its own dockview tab
 * (filename + media icon), and re-opening the same file activates the existing
 * tab. Files are read as raw bytes over IPC and held as in-memory blob URLs —
 * format support is bounded by Electron/Chromium codecs, so playback failures
 * degrade to a graceful message in the panel rather than a blank pane.
 *
 * Rich controls (zoom, scrub, waveform) are the WS9-8 follow-on.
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
export function mediaTabLabel(name: string): string {
  const MAX = 26
  if (name.length <= MAX) return name
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot) : ''
  const stem = dot > 0 ? name.slice(0, dot) : name
  const keep = Math.max(1, MAX - ext.length - 1)
  return `${stem.slice(0, keep)}…${ext}`
}

/**
 * Read `resolved` into a fresh blob URL and store it under `instanceId`,
 * revoking any URL previously held by that instance. No-op for non-media paths.
 */
async function loadInto(instanceId: string, resolved: string): Promise<void> {
  const ext = resolved.split('.').pop()?.toLowerCase() ?? ''
  const kind = mediaKindForExt(ext)
  if (!kind) return

  let url: string | null = null
  let error: string | null = null
  try {
    const bytes = await window.api.fsReadFileBytes(resolved)
    url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[ext] ?? '' }))
  } catch (e) {
    error = e instanceof Error ? e.message : 'Failed to read file'
  }

  const prev = entries.get(instanceId)
  if (prev?.url) URL.revokeObjectURL(prev.url)
  entries.set(instanceId, { path: resolved, name: basename(resolved), kind, url, error })
}

/** Pick the lowest unused `media-<n>` id, avoiding panels restored from layout. */
function nextInstanceId(): string {
  const api = dockviewApi.value
  let n = 1
  while (api?.getPanel(`media-${n}`)) n++
  return `media-${n}`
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

export function useMediaPanel(): {
  openMedia: (filepath: string) => Promise<void>
} {
  const appStore = useAppStore()

  async function openMedia(filepath: string): Promise<void> {
    const api = dockviewApi.value
    if (!api) return

    const resolved = resolveProjectFilePath(filepath, appStore.currentProject?.path)
    if (!isMediaPath(resolved)) return

    // Reuse an existing tab for the same file.
    for (const [id, entry] of entries) {
      if (entry.path === resolved) {
        api.getPanel(id)?.api.setActive()
        return
      }
    }

    const instanceId = nextInstanceId()
    api.addPanel({
      id: instanceId,
      component: 'mediaPanel',
      title: mediaTabLabel(basename(resolved)),
      tabComponent: 'panelTab',
      params: { path: resolved },
      position: { direction: 'right', referencePanel: 'chat' }
    })
    await loadInto(instanceId, resolved)
    api.getPanel(instanceId)?.api.setActive()
  }

  return { openMedia }
}
