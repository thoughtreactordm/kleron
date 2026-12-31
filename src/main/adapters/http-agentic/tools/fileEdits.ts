// What edit_file and write_file do to a file's text, and what the model is told about it. Pure: the
// tools read and write. A thrown message goes back to the model as the tool's error result.

const CONTEXT_LINES = 3
const MAX_REPLY_LINES = 40
const MAX_REPLY_LINE_CHARS = 300
const MAX_LISTED_MATCHES = 10

/** Overwrites of files shorter than this (in non-blank lines) are never refused. */
const SMALL_FILE_LINES = 10

const PREFIX_NOTE = 'the "12| " line numbers are not part of the file'

export interface FileEdit {
  oldString: string
  newString: string
  replaceAll: boolean
}

interface LineRange {
  from: number
  to: number
}

/** The file's text after `edit`, and the reply that shows it. Throws when it can't be applied. */
export function applyEdit(
  path: string,
  original: string,
  edit: FileEdit
): { updated: string; reply: string } {
  // Models send LF, so a CRLF file is matched as LF and gets its line endings back.
  const crlf = /\r\n/.test(original) && !/(^|[^\r])\n/.test(original)
  const toLf = (text: string): string => (crlf ? text.replace(/\r\n/g, '\n') : text)
  const text = toLf(original)
  const oldString = toLf(edit.oldString)
  const newString = toLf(edit.newString)

  if (oldString === newString) {
    throw new Error(
      `Nothing was changed in ${path}: old_string and new_string are the same. ` +
        'Put the text as it should become in new_string.'
    )
  }
  const matches = matchOffsets(text, oldString)
  if (matches.length === 0) {
    throw new Error(
      `old_string not found in ${path}. Nothing was changed. ` +
        'Copy the text exactly as it is in the file, spaces included.'
    )
  }
  if (matches.length > 1 && !edit.replaceAll) {
    throw new Error(severalMatchesMessage(path, text, matches))
  }

  const updated = text.split(oldString).join(newString)
  const newLineCount = newString.split('\n').length
  const shift = newString.length - oldString.length
  const changed = matches.slice(0, MAX_REPLY_LINES).map((offset, i): LineRange => {
    const from = lineAt(updated, offset + i * shift)
    return { from, to: from + newLineCount - 1 }
  })
  const count = `${matches.length} replacement${matches.length === 1 ? '' : 's'}`
  return {
    updated: crlf ? updated.replace(/\n/g, '\r\n') : updated,
    reply: `Edited ${path} (${count}). It now reads (${PREFIX_NOTE}):\n${excerpt(updated, changed)}`
  }
}

/**
 * Why overwriting `before` with `content` is refused, or undefined when it may go ahead. A model
 * that means to change a few lines sometimes sends only those lines as the whole file.
 */
export function overwriteRefusal(
  path: string,
  before: string,
  content: string
): string | undefined {
  const lines = meaningfulLines(before)
  if (lines.length < SMALL_FILE_LINES) return undefined
  const kept = new Map<string, number>()
  for (const line of meaningfulLines(content)) kept.set(line, (kept.get(line) ?? 0) + 1)
  let lost = 0
  for (const line of lines) {
    const left = kept.get(line) ?? 0
    if (left > 0) kept.set(line, left - 1)
    else lost++
  }
  if (lost * 2 <= lines.length) return undefined
  return (
    `Refused: ${path} already exists, and this would remove ${lost} of its ${lines.length} lines. ` +
    'Nothing was written. Use edit_file to change only the lines that need it.'
  )
}

function meaningfulLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function matchOffsets(text: string, needle: string): number[] {
  const offsets: number[] = []
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
    offsets.push(at)
  }
  return offsets
}

/** The 0-based line that `offset` is on. */
function lineAt(text: string, offset: number): number {
  let line = 0
  for (let at = text.indexOf('\n'); at !== -1 && at < offset; at = text.indexOf('\n', at + 1)) {
    line++
  }
  return line
}

/** The given line ranges with a few lines around each, numbered from 1 and capped. */
function excerpt(text: string, ranges: LineRange[]): string {
  const lines = text.split('\n')
  const out: string[] = []
  let next = 0
  for (const range of ranges) {
    const from = Math.max(next, range.from - CONTEXT_LINES)
    const to = Math.min(lines.length - 1, range.to + CONTEXT_LINES)
    if (from > to) continue
    if (out.length > 0 && from > next) out.push('...')
    for (let i = from; i <= to; i++) {
      if (out.length >= MAX_REPLY_LINES) {
        out.push('... (more changed lines not shown)')
        return out.join('\n')
      }
      out.push(`${i + 1}| ${lines[i].slice(0, MAX_REPLY_LINE_CHARS)}`)
    }
    next = to + 1
  }
  return out.join('\n')
}

function severalMatchesMessage(path: string, text: string, matches: number[]): string {
  const lines = matches.slice(0, MAX_LISTED_MATCHES).map((offset) => lineAt(text, offset) + 1)
  const more = matches.length > lines.length ? ', and more' : ''
  return (
    `old_string is not unique: it matches ${matches.length} places in ${path}, at lines ` +
    `${lines.join(', ')}${more}. Nothing was changed. Add the lines around the one you mean, so ` +
    'that old_string matches only there.'
  )
}
