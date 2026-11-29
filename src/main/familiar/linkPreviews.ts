// familiar/linkPreviews.ts — the title and thumbnail of a link on Familiar's
// cards (spec-familiar-sidekick SK9, §4.7), fetched by the host only while
// `familiar.linkPreviews.enabled` is on. One fetch per URL: the result is kept
// in `userData/familiar/media/links/` beside its thumbnail. The page's text is
// untrusted (D19): it goes to the card's display, never into a prompt or a
// stored attachment. Electron-free.

import fs from 'fs'
import path from 'path'
import { webVideoOf, type LinkPreview } from '../../shared/familiar/types'
import { fetchImageInto, mediaName, webUrl } from './attachments'

/** A page read gives up past this much HTML or this long. */
const PAGE_MAX_BYTES = 512 * 1024
const PAGE_FETCH_MS = 10_000
/** A title longer than this is cut. */
const TITLE_MAX = 200

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
}

/** HTML text with its entities decoded, control characters gone and spaces collapsed. */
function plainText(raw: string): string {
  return raw
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole
      const n =
        code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
    })
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A tag's attributes by lower-cased name. */
function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? ''
  }
  return out
}

/**
 * A page's title and image from its HTML: Open Graph first, then Twitter's
 * card, then `<title>`. The image is resolved against `pageUrl`; only http(s).
 */
export function parseLinkPreview(
  html: string,
  pageUrl: string
): { title?: string; imageUrl?: string } {
  const meta: Record<string, string> = {}
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributes(m[0])
    const name = (attrs.property ?? attrs.name ?? '').toLowerCase()
    if (name && attrs.content !== undefined && !(name in meta)) meta[name] = attrs.content
  }
  const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  const title = plainText(meta['og:title'] ?? meta['twitter:title'] ?? titleTag ?? '')
  const image = plainText(
    meta['og:image:secure_url'] ?? meta['og:image'] ?? meta['twitter:image'] ?? ''
  )
  let imageUrl: string | undefined
  if (image) {
    try {
      const resolved = new URL(image, pageUrl)
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') imageUrl = resolved.href
    } catch {
      // No usable image.
    }
  }
  return {
    ...(title && { title: title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title }),
    ...(imageUrl && { imageUrl })
  }
}

/** Up to {@link PAGE_MAX_BYTES} of an HTML page; throws on anything that isn't one. */
async function readPage(url: string): Promise<string> {
  const res = await fetch(webUrl(url, 'pages'), {
    signal: AbortSignal.timeout(PAGE_FETCH_MS),
    headers: { accept: 'text/html,application/xhtml+xml' }
  })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  const mime = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (mime !== 'text/html' && mime !== 'application/xhtml+xml') {
    throw new Error(`${url} isn't a web page (${mime || 'no content type'})`)
  }
  const reader = res.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < PAGE_MAX_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  await reader.cancel().catch(() => {
    // the stream may already be closed or errored; the body was read, cancel only frees it
  })
  return Buffer.concat(chunks).subarray(0, PAGE_MAX_BYTES).toString('utf8')
}

export interface LinkPreviewsDeps {
  /** `userData/familiar/media`; previews live in its `links/` folder. */
  mediaDir: string
  /** `familiar.linkPreviews.enabled`, read on every call. */
  enabled: () => boolean
  /** Seams for tests. */
  readPage?: (url: string) => Promise<string>
  fetchImage?: (dir: string, url: string) => Promise<string>
}

/**
 * Link previews, one fetch per URL (§4.7). Off, `preview` answers null and
 * touches no network. A failed fetch is transient (errorStrategy): it stays
 * quiet, answers null, and is tried again after a restart.
 */
export function createLinkPreviews(deps: LinkPreviewsDeps): {
  preview(url: string): Promise<LinkPreview | null>
} {
  const dir = path.join(deps.mediaDir, 'links')
  const pending = new Map<string, Promise<LinkPreview | null>>()
  const read = deps.readPage ?? readPage
  const fetchImage = deps.fetchImage ?? fetchImageInto

  async function load(url: string): Promise<LinkPreview | null> {
    const file = path.join(dir, mediaName(url, 'json'))
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as LinkPreview
    } catch {
      // Not fetched yet.
    }
    const video = webVideoOf(url)
    const page = await read(url)
      .then((html) => parseLinkPreview(html, url))
      .catch(() => null) // page unreachable or unparseable: fall back to the video thumbnail, if any
    const thumbUrl = video?.thumbUrl ?? page?.imageUrl
    fs.mkdirSync(dir, { recursive: true })
    // a thumbnail that won't download just leaves the preview without one
    const thumbPath = thumbUrl ? await fetchImage(dir, thumbUrl).catch(() => undefined) : undefined
    if (!page && !thumbPath) return null
    const preview: LinkPreview = {
      ...(page?.title && { title: page.title }),
      ...(thumbPath && { thumbPath })
    }
    fs.writeFileSync(file, JSON.stringify(preview))
    return preview
  }

  return {
    preview(url) {
      if (!deps.enabled()) return Promise.resolve(null)
      try {
        webUrl(url, 'links')
      } catch {
        // not a previewable web URL (wrong scheme, private host): no preview
        return Promise.resolve(null)
      }
      let found = pending.get(url)
      if (!found) {
        found = load(url).catch(() => null) // transient fetch/disk failure: no preview, retried after restart
        pending.set(url, found)
      }
      return found
    }
  }
}
