// familiar/attachments.ts — what Familiar's cards carry besides words
// (spec-familiar-sidekick SK9, SK11, §4.7): the artifact, card or doc a
// session's tool result made, which the host collects without the agent
// reporting it; local copies of images under `userData/familiar/media/<cardId>/`;
// and a long answer, written as a markdown artifact. Electron-free.

import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  ARTIFACT_TYPE_INFO,
  ARTIFACT_TYPES,
  ARTIFACTS_DIR,
  type ArtifactIngestResult,
  type ArtifactType
} from '../../shared/artifacts'
import { KLERON_DIR } from '../../shared/kanban'
import type { FamiliarAttachment } from '../../shared/familiar/types'
import { ArtifactStoreService } from '../services/artifacts/ArtifactStoreService'
import { kleronTool } from './policy/classify'

/** Something a tool result made: an attachment as is, or a screenshot to copy in first. */
export type CollectedAttachment =
  | { attachment: FamiliarAttachment }
  | { screenshot: { path: string; caption: string } }

/**
 * A link, image or video the agent reported (`kleron_familiar_report`): an
 * image or video by URL or local path.
 */
export type ReportedAttachment =
  | { kind: 'link'; url: string; title?: string; note?: string }
  | { kind: 'image'; url?: string; path?: string; caption?: string }
  | { kind: 'video'; url?: string; path?: string; title?: string }

/** The file I/O attachments need, so the engine stays testable without it. */
export interface AttachmentHooks {
  /** Copy a local image into the card's media folder; returns the copy's path. */
  copyImage(cardId: string, source: string): string
  /** Fetch an image URL into the card's media folder; returns the copy's path. */
  fetchImage(cardId: string, url: string): Promise<string>
  /** Write a markdown artifact into `root` (SK11). */
  writeAnswer(root: string, title: string, markdown: string): FamiliarAttachment
}

/** An image fetch gives up past this size or time. */
const IMAGE_MAX_BYTES = 10 * 1024 * 1024
const IMAGE_FETCH_MS = 15_000

const IMAGE_EXTS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp'
}
const MIME_OF: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.entries(IMAGE_EXTS).map(([mime, ext]) => [ext, mime])),
  jpeg: 'image/jpeg'
}

/** A tool result's JSON: the text as is, or the object inside it. */
function resultJson(content: string): Record<string, unknown> | null {
  const text = content.trim()
  for (const candidate of [text, text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)]) {
    if (!candidate.startsWith('{')) continue
    try {
      const value = JSON.parse(candidate) as unknown
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>
      }
    } catch {
      // Not this one.
    }
  }
  return null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** An artifact version's file, under the project its session writes to. */
export function artifactVersionPath(
  root: string,
  id: string,
  type: ArtifactType,
  version: number
): string {
  return path.join(
    root,
    KLERON_DIR,
    ARTIFACTS_DIR,
    id,
    `v${version}.${ARTIFACT_TYPE_INFO[type].ext}`
  )
}

/**
 * What a finished Kleron tool call made, read from its result (§4.7): an
 * artifact, an artifact's screenshot, a kanban card or a wiki doc. `root` is
 * the project the session's tools write to. Null for anything else.
 */
export function collectFromToolResult(
  toolName: string,
  content: string,
  root: string
): CollectedAttachment | null {
  const tool = kleronTool({ tool: toolName })
  if (!tool) return null
  const json = resultJson(content)
  if (!json) return null
  switch (tool) {
    case 'kleron_create_artifact': {
      const id = str(json.id)
      const type = json.type as ArtifactType
      const version = json.version
      if (!id || !ARTIFACT_TYPES.includes(type) || typeof version !== 'number') return null
      return {
        attachment: {
          kind: 'artifact',
          artifactId: id,
          artifactType: type,
          title: str(json.title) ?? id,
          version,
          path: artifactVersionPath(root, id, type, version)
        }
      }
    }
    case 'kleron_screenshot_artifact': {
      const shot = str(json.screenshotPath)
      if (!shot) return null
      const title = str(json.title) ?? str(json.id) ?? 'an artifact'
      const version = typeof json.version === 'number' ? ` v${json.version}` : ''
      return { screenshot: { path: shot, caption: `${title}${version}` } }
    }
    case 'kleron_kanban_create_card': {
      const taskId = str(json.taskId)
      return taskId
        ? { attachment: { kind: 'card', taskId, title: str(json.title) ?? taskId } }
        : null
    }
    case 'kleron_wiki_create': {
      const name = str(json.name)
      return name ? { attachment: { kind: 'doc', name, title: str(json.title) ?? name } } : null
    }
    default:
      return null
  }
}

/** A card id as a folder name: `request:01J…` → `request_01J…`. */
function folderOf(cardId: string): string {
  return cardId.replace(/[^A-Za-z0-9_-]/g, '_')
}

/** A media file's name: the source's hash, so the same image lands once per card. */
export function mediaName(source: string, ext: string): string {
  return `${crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)}.${ext}`
}

/** Write `markdown` into `root` as a markdown artifact, or a new version of `id`. */
export function writeMarkdownArtifact(
  root: string,
  title: string,
  markdown: string,
  id?: string
): ArtifactIngestResult {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-familiar-'))
  try {
    const source = path.join(dir, 'answer.md')
    fs.writeFileSync(source, markdown, 'utf8')
    return new ArtifactStoreService(() => root).ingest({
      ...(id && { id }),
      type: 'markdown',
      title,
      path: source
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** An http(s) URL, or a throw naming what it is instead. */
export function webUrl(url: string, what: string): URL {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Only http and https ${what} can be fetched, not ${parsed.protocol}`)
  }
  return parsed
}

/** Fetch an image URL into `dir`, named by the URL's hash; returns the copy's path. */
export async function fetchImageInto(dir: string, url: string): Promise<string> {
  const parsed = webUrl(url, 'images')
  const res = await fetch(parsed, { signal: AbortSignal.timeout(IMAGE_FETCH_MS) })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const ext = IMAGE_EXTS[mime]
  if (!ext) throw new Error(`${url} isn't an image (${mime || 'no content type'})`)
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (declared > IMAGE_MAX_BYTES) throw new Error(`${url} is larger than 10 MB`)
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.byteLength > IMAGE_MAX_BYTES) throw new Error(`${url} is larger than 10 MB`)
  const target = path.join(dir, mediaName(url, ext))
  fs.writeFileSync(target, bytes)
  return target
}

/** The attachment hooks over `mediaDir` (`userData/familiar/media`). */
export function createAttachmentHooks(mediaDir: string): AttachmentHooks {
  const folder = (cardId: string): string => {
    const dir = path.join(mediaDir, folderOf(cardId))
    fs.mkdirSync(dir, { recursive: true })
    return dir
  }
  return {
    copyImage(cardId, source) {
      const ext = path.extname(source).slice(1).toLowerCase()
      if (!MIME_OF[ext]) throw new Error(`${source} isn't an image Kleron can show.`)
      const target = path.join(folder(cardId), mediaName(path.resolve(source), ext))
      if (!fs.existsSync(target)) fs.copyFileSync(source, target)
      return target
    },
    fetchImage(cardId, url) {
      return fetchImageInto(folder(cardId), url)
    },
    writeAnswer(root, title, markdown) {
      const result = writeMarkdownArtifact(root, title, markdown)
      return {
        kind: 'artifact',
        artifactId: result.id,
        artifactType: 'markdown',
        title: result.meta.title,
        version: result.version,
        path: artifactVersionPath(root, result.id, 'markdown', result.version)
      }
    }
  }
}

/** A card image as a data URI, for the renderer; only files under `mediaDir`. */
export function readMediaDataUri(mediaDir: string, file: string): string {
  const root = path.resolve(mediaDir)
  const resolved = path.resolve(file)
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error("That file isn't one of Familiar's card images.")
  }
  const mime = MIME_OF[path.extname(resolved).slice(1).toLowerCase()]
  if (!mime) throw new Error(`${path.basename(resolved)} isn't an image.`)
  return `data:${mime};base64,${fs.readFileSync(resolved).toString('base64')}`
}
