export type PreviewSegmentKind = 'text' | 'bold' | 'italic' | 'code'

export interface PreviewSegment {
  kind: PreviewSegmentKind
  text: string
}

/**
 * Strip block-level markdown syntax and collapse newlines into a clean single-line
 * string suitable for compact chat previews.
 */
function cleanBlockMarkdown(raw: string): string {
  return raw
    .replace(/```[^\n]*\n?/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Remove unmatched trailing/leading markdown delimiters caused by DB preview truncation. */
function cleanStrayMarkers(text: string): string {
  return text.replace(/(^|\s)(\*\*|__|`)(?=\S)/g, '$1').replace(/(?<=\S)(\*\*|__|`)(?=\s|$)/g, '')
}

const INLINE_RE = /`([^`]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|(?<!\w)_([^_]+)_(?!\w)/g

/**
 * Lightweight, XSS-safe inline markdown tokenizer for single-line message previews.
 * Supports `code`, **bold**, and *italic* while stripping headings, links, fences, and bullets.
 */
export function parsePreviewMarkdown(raw: string | null | undefined): PreviewSegment[] {
  if (!raw) return []
  const cleaned = cleanBlockMarkdown(raw)
  if (!cleaned) return []

  const segments: PreviewSegment[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  INLINE_RE.lastIndex = 0

  while ((match = INLINE_RE.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      const plain = cleanStrayMarkers(cleaned.slice(lastIndex, match.index))
      if (plain) segments.push({ kind: 'text', text: plain })
    }
    if (match[1] !== undefined) {
      segments.push({ kind: 'code', text: match[1] })
    } else if (match[2] !== undefined || match[3] !== undefined) {
      segments.push({ kind: 'bold', text: match[2] ?? match[3] })
    } else if (match[4] !== undefined || match[5] !== undefined) {
      segments.push({ kind: 'italic', text: match[4] ?? match[5] })
    }
    lastIndex = INLINE_RE.lastIndex
  }

  if (lastIndex < cleaned.length) {
    const tail = cleanStrayMarkers(cleaned.slice(lastIndex))
    if (tail) segments.push({ kind: 'text', text: tail })
  }

  return segments
}

/** Plain-text version of a preview for fuzzy search matching. */
export function previewPlainText(raw: string | null | undefined): string {
  return parsePreviewMarkdown(raw)
    .map((s) => s.text)
    .join('')
}
