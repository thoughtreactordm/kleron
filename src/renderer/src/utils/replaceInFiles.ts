export interface ReplaceOptions {
  query: string
  isRegex: boolean
  caseSensitive: boolean
  wholeWord: boolean
}

export function buildReplaceRegex(opts: ReplaceOptions): RegExp | null {
  if (!opts.query) {
    return null
  }

  let pattern = opts.isRegex ? opts.query : opts.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  if (opts.wholeWord) {
    if (opts.isRegex) {
      pattern = `\\b(?:${pattern})\\b`
    } else {
      if (/^\w/.test(opts.query)) {
        pattern = `\\b${pattern}`
      }
      if (/\w$/.test(opts.query)) {
        pattern = `${pattern}\\b`
      }
    }
  }

  try {
    return new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi')
  } catch {
    return null
  }
}

export function computeReplacementText(
  match: RegExpExecArray,
  replacement: string,
  opts: ReplaceOptions
): string {
  if (!opts.isRegex) {
    return replacement
  }

  return replacement.replace(
    /\$(?:\$|&|`|'|<([^>]+)>|(\d{1,2}))/g,
    (token, groupName?: string, groupNum?: string) => {
      if (token === '$$') {
        return '$'
      }
      if (token === '$&') {
        return match[0]
      }
      if (token === '$`') {
        return match.input.slice(0, match.index)
      }
      if (token === "$'") {
        return match.input.slice(match.index + match[0].length)
      }
      if (groupName) {
        return match.groups?.[groupName] ?? ''
      }
      if (groupNum) {
        if (Number(groupNum) >= 1 && Number(groupNum) < match.length) {
          return match[Number(groupNum)] ?? ''
        }
      }
      return token
    }
  )
}

export function replaceLineMatchInContent(
  content: string,
  lineNumber: number,
  column: number,
  replacement: string,
  opts: ReplaceOptions
): { nextContent: string; replaced: boolean } {
  let lineStart = 0
  let lineEnd = content.length

  const lines = content.split('\n')
  if (lineNumber < 1 || lineNumber > lines.length) {
    return { nextContent: content, replaced: false }
  }

  for (let i = 0; i < lineNumber - 1; i++) {
    lineStart += lines[i].length + 1
  }

  if (lineNumber < lines.length) {
    lineEnd = lineStart + lines[lineNumber - 1].length
    if (content[lineEnd - 1] === '\r') {
      lineEnd--
    }
  }

  const lineText = content.slice(lineStart, lineEnd)
  const regex = buildReplaceRegex(opts)
  if (!regex) {
    return { nextContent: content, replaced: false }
  }

  let m: RegExpExecArray | null
  while ((m = regex.exec(lineText)) !== null) {
    if (m[0].length === 0) {
      regex.lastIndex++
      continue
    }
    if (m.index === column - 1 || (m.index <= column - 1 && column - 1 < m.index + m[0].length)) {
      const replacementText = computeReplacementText(m, replacement, opts)
      const before = content.slice(0, lineStart + m.index)
      const after = content.slice(lineStart + m.index + m[0].length)
      const nextContent = before + replacementText + after
      return { nextContent, replaced: true }
    }
    if (regex.lastIndex === m.index) {
      break
    }
  }

  return { nextContent: content, replaced: false }
}

/** Works line by line, as the search does, so `^`/`$` hold per line and no match spans two. */
export function replaceAllInContent(
  content: string,
  replacement: string,
  opts: ReplaceOptions
): { nextContent: string; count: number } {
  const regex = buildReplaceRegex(opts)
  if (!regex) {
    return { nextContent: content, count: 0 }
  }

  let count = 0
  const lines = content.split('\n').map((rawLine) => {
    const eol = rawLine.endsWith('\r') ? '\r' : ''
    const line = eol ? rawLine.slice(0, -1) : rawLine
    let nextLine = ''
    let lastIndex = 0
    let m: RegExpExecArray | null

    regex.lastIndex = 0
    while ((m = regex.exec(line)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex++
        continue
      }
      nextLine += line.slice(lastIndex, m.index) + computeReplacementText(m, replacement, opts)
      lastIndex = m.index + m[0].length
      count++
    }
    return nextLine + line.slice(lastIndex) + eol
  })

  return { nextContent: lines.join('\n'), count }
}

export interface DiffPreviewSegment {
  text: string
  kind: 'plain' | 'removed' | 'added'
}

export function buildLineDiffPreview(
  preview: string,
  ranges: { start: number; end: number }[],
  replacement: string,
  opts: ReplaceOptions
): DiffPreviewSegment[] {
  const validRanges = ranges
    .filter((r) => r.start >= 0 && r.end <= preview.length && r.start < r.end)
    .sort((a, b) => a.start - b.start)

  const segments: DiffPreviewSegment[] = []
  let cursor = 0

  for (const range of validRanges) {
    if (range.start < cursor) {
      continue
    }

    if (range.start > cursor) {
      segments.push({ text: preview.slice(cursor, range.start), kind: 'plain' })
    }

    const matchedText = preview.slice(range.start, range.end)
    segments.push({ text: matchedText, kind: 'removed' })

    let replacementText: string
    if (opts.isRegex) {
      const regex = buildReplaceRegex(opts)
      // Matched in place: a pattern like \B(oo) depends on the text around it.
      if (regex) regex.lastIndex = range.start
      const match = regex ? regex.exec(preview) : null
      if (match) {
        replacementText = computeReplacementText(match, replacement, opts)
      } else {
        replacementText = replacement
      }
    } else {
      replacementText = replacement
    }

    if (replacementText.length > 0) {
      segments.push({ text: replacementText, kind: 'added' })
    }

    cursor = range.end
  }

  if (cursor < preview.length) {
    segments.push({ text: preview.slice(cursor), kind: 'plain' })
  }

  return segments
}
