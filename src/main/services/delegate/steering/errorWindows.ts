// The files a rework's error output points into, cut to the lines around each error when long.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReworkFile } from '../../../../shared/delegate/steering'
import { canonicalLocalPath, toPosixPath } from '../../../../shared/platform'
import { isRealPathWithinRoot } from '../../../util/pathConfinement'
import { projectRelativePath } from './policy'

export const WHOLE_FILE_LINES = 400
const CONTEXT_LINES = 30
const MAX_FILE_BYTES = 2_000_000

/** `"src/my a.ts":120` and Python's `File "src/a.py", line 120`. */
const QUOTED =
  /(?<q>["'`])(?<quoted>[^"'`\r\n]{1,1000}\.[A-Za-z]\w{0,9})\k<q>(?::|\(|, line )(?<quotedLine>\d{1,7})/
/** `src/a.ts:120:5`, Rust's `--> src/a.rs:120:5`, and `src/a.cs(120,5)` from TypeScript and MSBuild. */
const PLAIN =
  /(?<![\w@./\\~-])(?<plain>(?:[A-Za-z]:(?=[\\/]))?[\w@./\\~-]*\.[A-Za-z]\w{0,9})(?::(?<colon>\d{1,7})|\((?<paren>\d{1,7})(?:[,-]\d+)*\))/
const REFERENCE = new RegExp(`${QUOTED.source}|${PLAIN.source}`, 'g')

/** Installed packages: a traceback runs through them, but a rework can't fix them. */
const VENDORED = new Set(['node_modules', 'site-packages'])
/** How many words before a match may belong to its path. */
const MAX_PATH_WORDS = 8
const MAX_PATH_CHARS = 1000

export interface FileReference {
  path: string
  lines: number[]
}

/** Where the project's own path last starts in `before`, in either slash style. -1 when it doesn't. */
function projectStart(before: string, projectPath: string): number {
  const windows = /^[A-Za-z]:/.test(projectPath)
  const plain = (p: string): string => (windows ? toPosixPath(p).toLowerCase() : p)
  return plain(before).lastIndexOf(`${plain(projectPath).replace(/\/$/, '')}/`)
}

/**
 * The whole path when spaces cut `tail` short. A space can as well be the gap before a path, so
 * what lies between is only joined on where that file `exists`.
 */
function pathWithSpaces(
  before: string,
  tail: string,
  projectPath: string,
  exists: (path: string) => boolean
): string | undefined {
  const line = before + tail
  const root = projectStart(line, projectPath)
  if (root >= 0) {
    const path = projectRelativePath(line.slice(root), projectPath)
    if (path && (!path.includes(' ') || exists(path))) return path
  }
  const words = before.split(/(?<= )/)
  for (let n = Math.min(MAX_PATH_WORDS, words.length); n > 0; n--) {
    const joined = words.slice(-n).join('') + tail
    const path = projectRelativePath(joined.replace(/^[^\w@./\\~-]+/, ''), projectPath)
    if (path && exists(path)) return path
  }
  return undefined
}

/** Every project file `text` names with a line, in the order they first appear. */
export function fileReferences(
  text: string,
  projectPath?: string,
  exists: (path: string) => boolean = () => false
): FileReference[] {
  const found = new Map<string, FileReference>()
  for (const match of text.matchAll(REFERENCE)) {
    const { quoted, quotedLine, plain, colon, paren } = match.groups ?? {}
    const lineStart = text.lastIndexOf('\n', match.index - 1) + 1
    const before = text.slice(Math.max(lineStart, match.index - MAX_PATH_CHARS), match.index)
    const path =
      (plain && projectPath && before.endsWith(' ')
        ? pathWithSpaces(before, plain, projectPath, exists)
        : undefined) ?? projectRelativePath(quoted ?? plain, projectPath)
    const line = Number(quotedLine ?? colon ?? paren)
    if (!path || line < 1 || path.split('/').some((part) => VENDORED.has(part))) continue
    const key = canonicalLocalPath(path)
    const reference = found.get(key) ?? { path, lines: [] }
    if (!reference.lines.includes(line)) reference.lines.push(line)
    found.set(key, reference)
  }
  return [...found.values()]
}

/** Inclusive line ranges around each error, with those that touch joined into one. */
export function windowsAround(lines: readonly number[], totalLines: number): [number, number][] {
  const ranges: [number, number][] = []
  for (const line of lines.filter((l) => l <= totalLines).sort((a, b) => a - b)) {
    const from = Math.max(1, line - CONTEXT_LINES)
    const to = Math.min(totalLines, line + CONTEXT_LINES)
    const last = ranges.at(-1)
    if (last && from <= last[1] + 1) last[1] = to
    else ranges.push([from, to])
  }
  return ranges
}

export interface ErrorSlice {
  text: string
  totalLines: number
  /** Absent when `text` is the whole file. */
  ranges?: [number, number][]
}

/** null when a long file has none of the lines, so there is nothing useful to show of it. */
export function sliceAround(source: string, lines: readonly number[]): ErrorSlice | null {
  const rows = source.split(/\r?\n/)
  if (rows.at(-1) === '') rows.pop()
  const totalLines = rows.length
  if (totalLines <= WHOLE_FILE_LINES) return { text: source, totalLines }
  const ranges = windowsAround(lines, totalLines)
  if (ranges.length === 0) return null
  const width = String(ranges.at(-1)?.[1]).length
  const text = ranges
    .map(([from, to]) =>
      rows
        .slice(from - 1, to)
        .map((row, i) => `${String(from + i).padStart(width)}| ${row}`)
        .join('\n')
    )
    .join('\n...\n')
  return { text, totalLines, ranges }
}

/** Says what a windowed preload is, so a delegate doesn't take the line numbers for file content. */
export function windowLabel(path: string, { totalLines, ranges }: ErrorSlice): string {
  if (!ranges) return path
  const shown = ranges.map(([from, to]) => `${from}-${to}`).join(', ')
  return `${path} (lines ${shown} of ${totalLines}; the "N| " in front of each line is not in the file)`
}

/** null for anything outside the project, missing, binary or huge: an error may name any path. */
export function readErrorSlice(
  projectPath: string,
  { path, lines }: FileReference
): ErrorSlice | null {
  if (!isRealPathWithinRoot(projectPath, path)) return null
  try {
    const file = resolve(projectPath, path)
    const stats = statSync(file)
    if (!stats.isFile() || stats.size > MAX_FILE_BYTES) return null
    const source = readFileSync(file, 'utf8')
    return source.includes('\0') ? null : sliceAround(source, lines)
  } catch {
    // missing or unreadable: an error can name a file that is gone
    return null
  }
}

/**
 * What a rework's prompt adds to its preload. A file the caller listed too is left to the caller
 * while it is short; past the limit its windows replace it, because sending it whole is the waste.
 */
export function findReworkFiles(
  prompt: string,
  projectPath: string,
  preloaded: readonly string[] = []
): ReworkFile[] {
  const listed = new Set(preloaded.map((p) => canonicalLocalPath(resolve(projectPath, p))))
  const exists = (path: string): boolean =>
    isRealPathWithinRoot(projectPath, path) && existsSync(resolve(projectPath, path))
  return fileReferences(prompt, projectPath, exists).flatMap((reference) => {
    const slice = readErrorSlice(projectPath, reference)
    if (!slice) return []
    if (!slice.ranges && listed.has(canonicalLocalPath(resolve(projectPath, reference.path)))) {
      return []
    }
    const { text, ...facts } = slice
    return [{ ...reference, bytes: Buffer.byteLength(text, 'utf8'), ...facts }]
  })
}
