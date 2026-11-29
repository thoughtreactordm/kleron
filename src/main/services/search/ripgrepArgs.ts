// =============================================================================
// Ripgrep argv + JSON stdout parser (WS29-4)
// =============================================================================
// Pure and electron-free so vitest can import it (there is no electron stub).
// Framing is newline-based: rg --json writes one JSON object per line, and a
// chunk boundary can fall in the middle of that line. Brace counting would
// mis-read braces inside path and preview strings.
// =============================================================================

import { SEARCH_PREVIEW_MAX_CHARS, type SearchStartOptions } from '../../../shared/search'

/** A match before the service stamps the workspace root onto it. */
export interface ParsedRipgrepMatch {
  /** Path rg printed, usually relative to the search cwd. */
  path: string
  line: number
  /** 1-based character column of the first match on the original line. */
  column: number
  preview: string
  ranges: { start: number; end: number }[]
}

/** Slide the preview once the first match starts past this character. */
const PREVIEW_HEAD_CHARS = 60
/** Characters of the line kept before a match that starts far to the right. */
const PREVIEW_LEAD_CHARS = 40

/**
 * Arguments for one `rg` invocation. The cwd is the workspace root and the
 * search path is `.`, so hits come back root-relative.
 */
export function buildRipgrepArgs(opts: SearchStartOptions): string[] {
  const args = [
    '--json',
    '--hidden',
    '-g',
    '!**/.git/**',
    '--max-columns',
    '1000',
    '--max-columns-preview'
  ]
  if (!opts.isRegex) args.push('-F')
  args.push(opts.caseSensitive ? '-s' : '-i')
  if (opts.wholeWord) args.push('-w')
  for (const glob of normalizeGlobs(opts.include, false)) args.push('-g', glob)
  for (const glob of normalizeGlobs(opts.exclude, true)) args.push('-g', glob)
  args.push('--', opts.query, '.')
  return args
}

/**
 * Reads `rg --json` stdout. `push` may be called with any slice of the stream;
 * `end` flushes a final line that arrived without a trailing newline.
 */
export class RipgrepJsonParser {
  private buffer = ''

  constructor(private readonly onMatch: (match: ParsedRipgrepMatch) => void) {}

  push(chunk: string): void {
    this.buffer += chunk
    let newline = this.buffer.indexOf('\n')
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline)
      this.buffer = this.buffer.slice(newline + 1)
      this.consume(line)
      newline = this.buffer.indexOf('\n')
    }
  }

  end(): void {
    const tail = this.buffer
    this.buffer = ''
    if (tail.trim()) this.consume(tail)
  }

  private consume(line: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      // partial or non-JSON line from ripgrep: skip it (per-line, so not logged)
      return
    }
    if (!parsed || typeof parsed !== 'object') return
    const event = parsed as { type?: unknown; data?: unknown }
    if (event.type !== 'match') return
    const match = parseMatch(event.data)
    if (match) this.onMatch(match)
  }
}

interface RgSubmatch {
  start?: number
  end?: number
}

function parseMatch(data: unknown): ParsedRipgrepMatch | null {
  if (!data || typeof data !== 'object') return null
  const record = data as {
    path?: { text?: unknown }
    lines?: { text?: unknown; bytes?: unknown }
    line_number?: unknown
    submatches?: RgSubmatch[]
  }
  // Non-UTF-8 lines are base64 in `bytes` and are not searchable text.
  if (!record.lines || record.lines.bytes != null || typeof record.lines.text !== 'string') {
    return null
  }
  if (typeof record.path?.text !== 'string') return null
  if (typeof record.line_number !== 'number' || !Number.isFinite(record.line_number)) return null

  const raw = record.lines.text
  const ranges = rangesFromSubmatches(raw, record.submatches ?? [])
  if (ranges.length === 0) return null

  const stripped = raw.replace(/\r?\n$/, '')
  const preview = windowPreview(stripped, ranges)
  return {
    path: record.path.text,
    line: record.line_number,
    column: ranges[0].start + 1,
    preview: preview.preview,
    ranges: preview.ranges
  }
}

/** rg's submatch offsets are UTF-8 bytes. Previews and columns are JS characters. */
function rangesFromSubmatches(
  raw: string,
  submatches: readonly RgSubmatch[]
): { start: number; end: number }[] {
  const limit = raw.replace(/\r?\n$/, '').length
  const ranges: { start: number; end: number }[] = []
  for (const sub of submatches) {
    if (typeof sub.start !== 'number' || typeof sub.end !== 'number') continue
    const start = Math.min(charIndexAtByte(raw, sub.start), limit)
    const end = Math.min(charIndexAtByte(raw, sub.end), limit)
    if (start < end) ranges.push({ start, end })
  }
  return ranges
}

function charIndexAtByte(text: string, byteOffset: number): number {
  if (byteOffset <= 0) return 0
  let bytes = 0
  for (let i = 0; i < text.length; ) {
    const unit = text.charCodeAt(i)
    const width = unit >= 0xd800 && unit <= 0xdbff && i + 1 < text.length ? 2 : 1
    const size = Buffer.byteLength(text.slice(i, i + width))
    if (bytes + size > byteOffset) return i
    bytes += size
    i += width
    if (bytes === byteOffset) return i
  }
  return text.length
}

function windowPreview(
  line: string,
  ranges: { start: number; end: number }[]
): { preview: string; ranges: { start: number; end: number }[] } {
  let preview = line
  let next = ranges
  const first = next[0]?.start ?? 0
  if (first > PREVIEW_HEAD_CHARS) {
    const cut = Math.max(0, first - PREVIEW_LEAD_CHARS)
    if (cut > 0) {
      preview = `…${line.slice(cut)}`
      next = shiftRanges(next, cut)
    }
  }
  if (preview.length > SEARCH_PREVIEW_MAX_CHARS) {
    preview = preview.slice(0, SEARCH_PREVIEW_MAX_CHARS)
    next = clipRanges(next, preview.length)
  }
  return { preview, ranges: next }
}

/** `cut` characters were removed and one ellipsis was added in their place. */
function shiftRanges(
  ranges: { start: number; end: number }[],
  cut: number
): { start: number; end: number }[] {
  const delta = cut - 1
  const shifted: { start: number; end: number }[] = []
  for (const range of ranges) {
    if (range.end <= cut) continue
    const start = Math.max(range.start, cut) - delta
    const end = range.end - delta
    if (start < end) shifted.push({ start, end })
  }
  return shifted
}

function clipRanges(
  ranges: { start: number; end: number }[],
  max: number
): { start: number; end: number }[] {
  const clipped: { start: number; end: number }[] = []
  for (const range of ranges) {
    if (range.start >= max) continue
    const end = Math.min(range.end, max)
    if (range.start < end) clipped.push({ start: range.start, end })
  }
  return clipped
}

/**
 * Trim, split commas, drop empties, strip a leading `./` and a trailing slash.
 * A bare directory (`src`, no glob character and no extension) becomes `src/**`.
 * Excludes gain a single `!` prefix.
 */
function normalizeGlobs(entries: string[] | undefined, exclude: boolean): string[] {
  const globs: string[] = []
  for (const entry of entries ?? []) {
    for (const piece of entry.split(',')) {
      let raw = piece.trim()
      if (!raw) continue
      if (exclude && raw.startsWith('!')) raw = raw.slice(1).trim()
      const glob = normalizeGlob(raw)
      if (!glob) continue
      globs.push(exclude ? `!${glob}` : glob)
    }
  }
  return globs
}

function normalizeGlob(raw: string): string | null {
  let glob = raw.trim()
  if (!glob) return null
  while (glob.startsWith('./')) glob = glob.slice(2)
  while (glob.endsWith('/')) glob = glob.slice(0, -1)
  if (!glob) return null
  if (isFolderish(glob)) return `${glob}/**`
  return glob
}

function isFolderish(glob: string): boolean {
  if (/[*?[{]/.test(glob)) return false
  const base = glob.slice(glob.lastIndexOf('/') + 1)
  return base.length > 0 && !base.includes('.')
}
