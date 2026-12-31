// The size-limited diff of what a job wrote, returned with its result: checks can pass on work that
// isn't what was asked, and the lead can only tell by reading it.

import { relative, sep } from 'path'
import { unifiedHunks } from '../../../shared/editSliceDiff'
import type { TaggedWrite } from './steering/attribution'

const MAX_DIFF_CHARS = 8_000
const MAX_LINE_CHARS = 300

/** One file's diff, and what to say about it when its text can't be shown. */
function fileLines(name: string, { before, after, changedAt }: TaggedWrite): string[] {
  const only = (why: string): string[] => [`${name}: ${why}`]
  if (after === null) return only('no diff; the file is gone, or too large to show')
  if (before === null && changedAt !== undefined) {
    return only('no diff; the file was too large to keep its earlier text')
  }
  if (`${before ?? ''}${after}`.includes('\0')) return only('no diff; binary file')
  if (before === after) return only('no diff; its text is the same as when the job reached it')
  const hunks = unifiedHunks(before ?? '', after)
  const lines = hunks.length > 0 ? hunks : ['(only line endings or empty lines changed)']
  return [`--- ${before === null ? '/dev/null' : name}`, `+++ ${name}`, ...lines]
}

/** Keeps whole lines up to `budget` characters and says how many were left out. */
function cut(lines: string[], budget: number): string {
  const kept: string[] = []
  let used = 0
  for (const line of lines) {
    const shown = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line
    if (used + shown.length + 1 > budget) break
    kept.push(shown)
    used += shown.length + 1
  }
  const left = lines.length - kept.length
  if (left > 0) kept.push(`(${left} more lines of this file's diff not shown)`)
  return kept.join('\n')
}

/** Undefined when the job wrote nothing. Paths are relative to `cwd`. */
export function writtenDiff(writes: readonly TaggedWrite[], cwd: string): string | undefined {
  if (writes.length === 0) return undefined
  const files = writes
    .map((write) => {
      const name = relative(cwd, write.path).split(sep).join('/')
      const lines = fileLines(name, write)
      return { name, lines, size: lines.join('\n').length }
    })
    // Smallest first, so one large file can't use up the room of the others.
    .sort((a, b) => a.size - b.size)
  const parts: string[] = []
  const unshown: string[] = []
  let room = MAX_DIFF_CHARS
  for (const [i, { name, lines }] of files.entries()) {
    const share = Math.floor(room / (files.length - i))
    // The two header lines and a little of the change, or the name alone.
    if (share < 2 * name.length + 100) {
      unshown.push(name)
      continue
    }
    const part = cut(lines, share)
    parts.push(part)
    room -= part.length
  }
  if (unshown.length > 0) {
    const names = unshown.slice(0, 20).join(', ')
    const more = unshown.length > 20 ? ` and ${unshown.length - 20} more` : ''
    parts.push(`Also written, with no room for a diff here: ${names}${more}`)
  }
  return parts.join('\n')
}
