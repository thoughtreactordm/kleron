import type { DiffCardFile, DiffOmitted, DiffTruncation } from '@shared/diffCard'
import { stripDiffHeaders } from '@renderer/utils/patch'

const TRUNCATION_NOTES: Record<DiffTruncation, string> = {
  size: 'Too large to show inline.',
  generated: 'Generated file, not shown inline.',
  count: 'Not shown inline: this turn changed too many files.'
}

/** What the card shows in place of a file's patch, or null when it has one. */
export function truncationNote(file: DiffCardFile): string | null {
  return file.truncated ? TRUNCATION_NOTES[file.truncated] : null
}

/**
 * The collapsed card's preview: the first `limit` lines of the first file that
 * still has a patch. Empty when every file was truncated.
 */
export function diffPreview(files: DiffCardFile[], limit: number): string {
  const first = files.find((f) => f.patch)
  if (!first) return ''
  const lines = stripDiffHeaders(first.patch).split('\n')
  const preview = lines.slice(0, limit).join('\n')
  return lines.length > limit ? preview + '\n...' : preview
}

/** Card totals, counting the files left off it as well. */
export function diffTotals(
  files: DiffCardFile[],
  omitted?: DiffOmitted
): { files: number; additions: number; deletions: number } {
  return {
    files: files.length + (omitted?.files ?? 0),
    additions: files.reduce((s, f) => s + f.additions, omitted?.additions ?? 0),
    deletions: files.reduce((s, f) => s + f.deletions, omitted?.deletions ?? 0)
  }
}

/** The line under the file list for files left off the card, or null. */
export function omittedNote(omitted?: DiffOmitted): string | null {
  if (!omitted?.files) return null
  const n = omitted.files
  return `${n} more file${n === 1 ? '' : 's'} (+${omitted.additions} −${omitted.deletions}) not listed.`
}
