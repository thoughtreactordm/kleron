/**
 * Builds a compact unified-diff slice from an agent file-edit tool call, for per-edit diffs shown
 * mid-stream in the chat renderer. Input shapes: `old_string`/`new_string`, MultiEdit `edits`, and
 * full-content writes (`before_content` snapshot when present).
 */

export interface EditSliceFile {
  filePath: string
  patch: string
  additions: number
  deletions: number
}

/** Soft cap so a huge rewrite doesn't freeze the renderer on LCS. */
const MAX_DIFF_LINES = 4_000

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function extractFilePath(input: Record<string, unknown>): string | undefined {
  return (
    asString(input.file_path) ??
    asString(input.path) ??
    asString(input.filePath) ??
    asString(input.file)
  )
}

function countPlusMinus(hunkLines: string[]): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of hunkLines) {
    if (line.startsWith('+')) additions++
    else if (line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

function formatHunk(
  oldStart: number,
  oldCount: number,
  newStart: number,
  newCount: number
): string {
  return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`
}

/** Splits both sides into lines. A final newline they share ends a line, it doesn't start one. */
function splitSides(before: string, after: string): [string[], string[]] {
  const closed = [before, after].every((text) => text === '' || text.endsWith('\n'))
  const split = (text: string): string[] =>
    text === '' ? [] : (closed ? text.slice(0, -1) : text).split('\n')
  return [split(before), split(after)]
}

/** Both texts as one list of ` `, `-` and `+` lines, or null when they are too long to compare. */
function diffLines(before: string, after: string): string[] | null {
  const [a, b] = splitSides(before, after)
  // Only what lies between the lines both sides start and end with needs comparing.
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  const shorter = Math.min(a.length, b.length) - head
  while (tail < shorter && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++

  const n = a.length - head - tail
  const m = b.length - head - tail
  if (n > MAX_DIFF_LINES || m > MAX_DIFF_LINES) return null
  const oldLine = (i: number): string => a[head + i - 1]
  const newLine = (j: number): string => b[head + j - 1]
  // dp[i][j] = LCS length of the first i old lines and the first j new ones
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] =
        oldLine(i) === newLine(j) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
    }
  }

  const middle: string[] = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    if (oldLine(i) === newLine(j)) {
      middle.push(` ${oldLine(i)}`)
      i--
      j--
    } else if (dp[i - 1][j] > dp[i][j - 1]) {
      middle.push(`-${oldLine(i--)}`)
    } else {
      middle.push(`+${newLine(j--)}`)
    }
  }
  while (i > 0) middle.push(`-${oldLine(i--)}`)
  while (j > 0) middle.push(`+${newLine(j--)}`)
  const same = (lines: string[]): string[] => lines.map((line) => ` ${line}`)
  return [...same(a.slice(0, head)), ...middle.reverse(), ...same(tail > 0 ? a.slice(-tail) : [])]
}

const isChange = (line: string): boolean => !line.startsWith(' ')

/**
 * The changes between two texts as unified hunks (no file headers), each with `context` lines
 * around it. Changes more than `mergeWithin` lines apart get a hunk of their own. Texts too long to
 * compare come back as one hunk that replaces everything.
 */
export function unifiedHunks(
  before: string,
  after: string,
  context = 3,
  mergeWithin = context * 2
): string[] {
  const body = diffLines(before, after)
  if (!body) return hunkFromReplacement(before, after)
  const out: string[] = []
  let oldLine = 1
  let newLine = 1
  let done = 0
  const skipTo = (end: number): void => {
    for (; done < end; done++) {
      if (!body[done].startsWith('+')) oldLine++
      if (!body[done].startsWith('-')) newLine++
    }
  }
  for (let at = body.findIndex(isChange); at !== -1;) {
    let last = at
    let next = -1
    for (let k = at + 1; k < body.length; k++) {
      if (!isChange(body[k])) continue
      if (k - last - 1 > mergeWithin) {
        next = k
        break
      }
      last = k
    }
    const lines = body.slice(Math.max(0, at - context), last + 1 + context)
    skipTo(Math.max(0, at - context))
    const oldCount = lines.filter((l) => !l.startsWith('+')).length
    const newCount = lines.filter((l) => !l.startsWith('-')).length
    out.push(formatHunk(oldLine, oldCount || 1, newLine, newCount || 1), ...lines)
    at = next
  }
  return out
}

/** The one hunk a chat card shows for an edit, from its first change to its last. */
const cardHunk = (before: string, after: string): string[] =>
  unifiedHunks(before, after, 2, Infinity)

function wrapPatch(filePath: string, hunkLines: string[]): EditSliceFile | null {
  if (hunkLines.length === 0) return null
  const patch = [`--- a/${filePath}`, `+++ b/${filePath}`, ...hunkLines].join('\n')
  const { additions, deletions } = countPlusMinus(hunkLines)
  return { filePath, patch, additions, deletions }
}

function hunkFromReplacement(oldString: string, newString: string): string[] {
  const [oldLines, newLines] = splitSides(oldString, newString)
  const lines: string[] = [formatHunk(1, oldLines.length || 1, 1, newLines.length || 1)]
  for (const line of oldLines) lines.push(`-${line}`)
  for (const line of newLines) lines.push(`+${line}`)
  return lines
}

/**
 * Derive a per-edit diff slice from a file-edit tool invocation, or null when
 * the input doesn't carry enough to render a meaningful before/after.
 */
export function buildEditSliceDiff(
  toolName: string,
  toolInput: Record<string, unknown> | undefined
): EditSliceFile | null {
  if (!toolInput) return null
  const filePath = extractFilePath(toolInput)
  if (!filePath) return null

  const name = toolName.toLowerCase()

  const oldString = asString(toolInput.old_string) ?? asString(toolInput.oldString)
  const newString = asString(toolInput.new_string) ?? asString(toolInput.newString)
  if (oldString !== undefined && newString !== undefined) {
    return wrapPatch(filePath, hunkFromReplacement(oldString, newString))
  }

  const edits = toolInput.edits
  if (Array.isArray(edits) && edits.length > 0) {
    const hunks: string[] = []
    for (const edit of edits) {
      if (!edit || typeof edit !== 'object') continue
      const e = edit as Record<string, unknown>
      const o = asString(e.old_string) ?? asString(e.oldString)
      const n = asString(e.new_string) ?? asString(e.newString)
      if (o === undefined || n === undefined) continue
      hunks.push(...hunkFromReplacement(o, n))
    }
    return wrapPatch(filePath, hunks)
  }

  const content = asString(toolInput.content)
  if (content === undefined) return null

  const isWriteTool =
    name === 'write' || name === 'write_file' || name.endsWith('write') || name.includes('write_')
  const hasBeforeKey = Object.prototype.hasOwnProperty.call(toolInput, 'before_content')
  if (!isWriteTool && !hasBeforeKey) return null

  const beforeContent = asString(toolInput.before_content)
  if (hasBeforeKey) {
    // null/absent string → new file (all additions); string → true before/after
    return wrapPatch(filePath, cardHunk(beforeContent ?? '', content))
  }

  // No snapshot (e.g. Claude Write) — render as a full-file add
  return wrapPatch(filePath, cardHunk('', content))
}
