/**
 * Build a compact unified-diff slice from an agent file-edit tool invocation.
 *
 * Used by the chat renderer to show harness-grade per-edit diffs mid-stream.
 * Input shapes covered:
 *   - HTTP `edit_file` / Claude `Edit` — `old_string` + `new_string`
 *   - Claude `MultiEdit` — `edits: [{ old_string, new_string }]`
 *   - HTTP `write_file` (with `before_content` snapshot) / Claude `Write` — full content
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

function countPlusMinus(patch: string): { additions: number; deletions: number } {
  let additions = 0
  let deletions = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue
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

/**
 * Line-oriented LCS diff. Returns unified hunk body lines (no file headers).
 * Falls back to a full replace hunk when either side exceeds MAX_DIFF_LINES.
 */
function lineDiff(before: string, after: string): string[] {
  const a = before === '' ? [] : before.split('\n')
  const b = after === '' ? [] : after.split('\n')

  if (a.length === 0 && b.length === 0) return []

  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    return hunkFromReplacement(before, after)
  }

  const n = a.length
  const m = b.length
  // dp[i][j] = LCS length of a[0..i) × b[0..j)
  const dp: Int32Array[] = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
    }
  }

  const body: string[] = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      body.push(` ${a[i - 1]}`)
      i--
      j--
    } else if (dp[i - 1][j] >= dp[i][j - 1]) {
      body.push(`-${a[i - 1]}`)
      i--
    } else {
      body.push(`+${b[j - 1]}`)
      j--
    }
  }
  while (i > 0) body.push(`-${a[--i]}`)
  while (j > 0) body.push(`+${b[--j]}`)
  body.reverse()

  if (!body.some((l) => l.startsWith('+') || l.startsWith('-'))) return []

  // Trim leading/trailing pure context for a tighter slice preview.
  let start = 0
  let end = body.length
  while (start < end && body[start].startsWith(' ')) start++
  while (end > start && body[end - 1].startsWith(' ')) end--
  const CONTEXT = 2
  start = Math.max(0, start - CONTEXT)
  end = Math.min(body.length, end + CONTEXT)
  const sliced = body.slice(start, end)

  let oldStart = 1
  let newStart = 1
  for (let k = 0; k < start; k++) {
    const l = body[k]
    if (l.startsWith(' ') || l.startsWith('-')) oldStart++
    if (l.startsWith(' ') || l.startsWith('+')) newStart++
  }
  let oldCount = 0
  let newCount = 0
  for (const l of sliced) {
    if (l.startsWith(' ') || l.startsWith('-')) oldCount++
    if (l.startsWith(' ') || l.startsWith('+')) newCount++
  }

  return [formatHunk(oldStart, oldCount || 1, newStart, newCount || 1), ...sliced]
}

function wrapPatch(filePath: string, hunkLines: string[]): EditSliceFile | null {
  if (hunkLines.length === 0) return null
  const patch = [`--- a/${filePath}`, `+++ b/${filePath}`, ...hunkLines].join('\n')
  const { additions, deletions } = countPlusMinus(patch)
  return { filePath, patch, additions, deletions }
}

function hunkFromReplacement(oldString: string, newString: string): string[] {
  const oldLines = oldString.length === 0 ? [] : oldString.split('\n')
  const newLines = newString.length === 0 ? [] : newString.split('\n')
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

  // edit_file / Edit — string replacement
  const oldString = asString(toolInput.old_string) ?? asString(toolInput.oldString)
  const newString = asString(toolInput.new_string) ?? asString(toolInput.newString)
  if (oldString !== undefined && newString !== undefined) {
    return wrapPatch(filePath, hunkFromReplacement(oldString, newString))
  }

  // MultiEdit — list of replacements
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

  // write_file / Write — full content; prefer before_content snapshot when present
  const content = asString(toolInput.content)
  if (content === undefined) return null

  const isWriteTool =
    name === 'write' || name === 'write_file' || name.endsWith('write') || name.includes('write_')
  const hasBeforeKey = Object.prototype.hasOwnProperty.call(toolInput, 'before_content')
  if (!isWriteTool && !hasBeforeKey) return null

  const beforeContent = asString(toolInput.before_content)
  if (hasBeforeKey) {
    // null/absent string → new file (all additions); string → true before/after
    return wrapPatch(filePath, lineDiff(beforeContent ?? '', content))
  }

  // No snapshot (e.g. Claude Write) — render as a full-file add
  return wrapPatch(filePath, lineDiff('', content))
}

/**
 * Whether a tool-use part should be promoted to an inline diff slice rather
 * than a plain chip (and whether consecutive identical tool names should be
 * collapsed — they shouldn't for file edits).
 */
export function isFileEditSliceCandidate(
  toolName: string,
  filePath: string | undefined,
  toolInput: Record<string, unknown> | undefined
): boolean {
  if (!filePath) return false
  return buildEditSliceDiff(toolName, toolInput) !== null
}
