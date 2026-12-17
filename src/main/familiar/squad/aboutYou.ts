// familiar/squad/aboutYou.ts — shared owner preferences `~/.kleron/familiars/you.md`
// and pure markdown doc-edit helpers shared with `SquadRoster.editPlaybook`
// (spec-familiar-polish-2 §7.1–7.2, FP5).
//
// - One plain markdown file at `~/.kleron/familiars/you.md`, read into every
//   Familiar's job brief (`## About you`) and Hub thread (`About the owner:`).
// - Created lazily on first "Edit file" (`ensureFile`) or when the user accepts
//   a `target: 'you'` edit proposal (`applyEdit`).
// - One-time non-destructive migration: if `you.md` does not exist and legacy
//   `memory/you/*.md` notes are present, fold them into `you.md` as bullets and
//   leave `memory/` untouched on disk as backup.

import fs from 'fs/promises'
import path from 'path'
import { atomicWriteFile } from '../../util/atomicWrite'
import { parse as parseFrontmatter } from '../../util/frontmatter'

export const ABOUT_YOU_FILENAME = 'you.md'
export const ABOUT_YOU_STARTER = '# About you\n\n'

/** Max chars injected from `you.md` into a prompt (~1k tokens). */
export const ABOUT_YOU_MAX_CHARS = 4_000

/** Max chars kept in a `doc-edit` ask's `before`/`after` preview snippet. */
export const DOC_EDIT_PREVIEW_MAX = 600

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException)?.code === 'ENOENT'

export type DocEditOp = 'append' | 'replace'

export interface MarkdownDocEdit {
  op: DocEditOp
  /** Heading (without `##`) under which to append. Used with `op: 'append'`. */
  section?: string
  /** Exact existing substring to replace. Required with `op: 'replace'`. */
  find?: string
  /** Text to append or substitute (empty string deletes the matched `find` snippet). */
  content: string
}

export type DocEditErrorCode = 'invalid' | 'not-found' | 'ambiguous'

export class DocEditError extends Error {
  readonly code: DocEditErrorCode
  constructor(code: DocEditErrorCode, message: string) {
    super(message)
    this.name = 'DocEditError'
    this.code = code
  }
}

export interface DocEditPreview {
  before?: string
  after: string
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

function cleanSectionName(section?: string): string {
  return (
    section
      ?.trim()
      .replace(/^#+\s*/, '')
      .trim() ?? ''
  )
}

function isBulletLine(line: string): boolean {
  return /^[ \t]*[-*+][ \t]+/.test(line)
}

function truncateSnippet(text: string, max = DOC_EDIT_PREVIEW_MAX): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

function findSectionRange(doc: string, heading: string): { start: number; end: number } | null {
  const target = heading.toLowerCase()
  const headingRe = /^##[ \t]+(.+?)[ \t]*$/gm
  let match: RegExpExecArray | null
  while ((match = headingRe.exec(doc)) !== null) {
    if (match[1].trim().toLowerCase() !== target) continue
    const afterHeading = match.index + match[0].length
    const rest = doc.slice(afterHeading)
    const nextHeading = /\n#{1,2}[ \t]+\S/.exec(rest)
    const end = nextHeading ? afterHeading + nextHeading.index : doc.length
    return { start: match.index, end }
  }
  return null
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0
  let from = 0
  while (true) {
    const idx = haystack.indexOf(needle, from)
    if (idx === -1) return count
    count += 1
    from = idx + needle.length
  }
}

function joinAppend(existing: string, addition: string): string {
  const left = existing.replace(/[ \t\n]+$/, '')
  const right = addition.trim()
  if (!left) return `${right}\n`
  const lastLine = left.slice(left.lastIndexOf('\n') + 1)
  const firstAddedLine = right.split('\n', 1)[0] ?? ''
  const sep = isBulletLine(lastLine) && isBulletLine(firstAddedLine) ? '\n' : '\n\n'
  return `${left}${sep}${right}`
}

/**
 * Validate `edit` against `current` markdown body, apply it, and return both
 * the updated markdown text and concise `before`/`after` preview snippets.
 * Throws {@link DocEditError} on invalid arguments, missing `find`, or
 * ambiguous (multi-match) `find`.
 */
export function applyMarkdownEdit(
  current: string,
  edit: MarkdownDocEdit,
  opts: { targetLabel: string; drift?: boolean } = { targetLabel: 'the file' }
): { next: string; preview: DocEditPreview } {
  const doc = normalizeNewlines(current)
  const label = opts.targetLabel

  if (edit.op === 'append') {
    const content = normalizeNewlines(edit.content).trim()
    if (!content) {
      throw new DocEditError('invalid', 'content is required when op is "append"')
    }
    const section = cleanSectionName(edit.section)
    if (section) {
      const range = findSectionRange(doc, section)
      if (range) {
        const beforeSec = doc.slice(0, range.end)
        const afterSec = doc.slice(range.end)
        const updatedSec = joinAppend(beforeSec, content)
        const tail = afterSec.replace(/^\n+/, '')
        const next = tail ? `${updatedSec}\n\n${tail}` : `${updatedSec}\n`
        return { next, preview: { after: truncateSnippet(content) } }
      }
      const trimmedDoc = doc.replace(/[ \t\n]+$/, '')
      const block = `## ${section}\n\n${content}`
      const next = trimmedDoc ? `${trimmedDoc}\n\n${block}\n` : `${block}\n`
      return { next, preview: { after: truncateSnippet(block) } }
    }
    const next = `${joinAppend(doc, content)}\n`
    return { next, preview: { after: truncateSnippet(content) } }
  }

  if (edit.op === 'replace') {
    const find = normalizeNewlines(edit.find ?? '')
    if (!find) {
      throw new DocEditError('invalid', 'find is required when op is "replace"')
    }
    const count = countOccurrences(doc, find)
    if (count === 0) {
      const msg = opts.drift
        ? `Couldn't apply edit: the target text in ${label} changed since this proposal was created. Open the file to edit it directly or ask the Familiar to re-propose.`
        : `Could not find the exact text to replace in ${label}. Re-read the file and pass an exact existing substring in find.`
      throw new DocEditError('not-found', msg)
    }
    if (count > 1) {
      const msg = opts.drift
        ? `Couldn't apply edit: the target text in ${label} now matches ${count} places. Open the file to edit it directly or ask the Familiar to re-propose.`
        : `Found ${count} matches for find in ${label}. Include a bit more surrounding context so it matches a single location.`
      throw new DocEditError('ambiguous', msg)
    }
    const replacement = normalizeNewlines(edit.content)
    const idx = doc.indexOf(find)
    const before = doc.slice(0, idx)
    const after = doc.slice(idx + find.length)
    let next: string
    if (replacement === '') {
      const startsLine = idx === 0 || before.endsWith('\n')
      const endsLine = after === '' || after.startsWith('\n')
      if (startsLine && endsLine) {
        if (after.startsWith('\n')) {
          next = before + after.slice(1)
        } else if (before.endsWith('\n')) {
          next = before.slice(0, -1) + after
        } else {
          next = before + after
        }
      } else {
        next = before + after
      }
      next = next.replace(/\n{3,}/g, '\n\n')
    } else {
      next = before + replacement + after
    }
    if (next && !next.endsWith('\n')) next += '\n'
    return {
      next,
      preview: {
        before: truncateSnippet(find),
        after: truncateSnippet(replacement)
      }
    }
  }

  throw new DocEditError('invalid', `Unsupported edit op "${String(edit.op)}"`)
}

/**
 * Strip a leading `# About you` title, return `null` when empty or starter-only,
 * and cap the remainder at {@link ABOUT_YOU_MAX_CHARS} with a clean truncation note.
 */
export function formatAboutYouForPrompt(
  raw: string,
  maxChars = ABOUT_YOU_MAX_CHARS
): string | null {
  const normalized = normalizeNewlines(raw).trim()
  if (!normalized) return null
  const body = normalized.replace(/^#[ \t]+about[ \t]+you[ \t]*(?:\n|$)/i, '').trim()
  if (!body) return null
  if (body.length <= maxChars) return body
  const notice = `\n\n… (truncated at ${maxChars} chars; full file at ~/.kleron/familiars/${ABOUT_YOU_FILENAME})`
  const budget = Math.max(0, maxChars - notice.length)
  if (budget === 0) return body.slice(0, maxChars)
  let slice = body.slice(0, budget)
  const lastBreak = slice.lastIndexOf('\n')
  if (lastBreak > budget * 0.6) {
    slice = slice.slice(0, lastBreak)
  }
  return `${slice.trimEnd()}${notice}`
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function legacyTime(v: unknown, fallback: number): number {
  if (v === undefined || v === null || v === '') return fallback
  const ms = typeof v === 'number' ? v : v instanceof Date ? v.getTime() : Date.parse(String(v))
  return Number.isFinite(ms) ? ms : fallback
}

interface LegacyYouNote {
  name: string
  summary: string
  body: string
  createdAt: number
}

export class SquadAboutYou {
  readonly filePath: string
  private readonly dir: string
  private cache = ''
  private inFlightRead: Promise<string> | null = null
  private migrationChecked = false
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    dir: string,
    private readonly onWrite?: () => void
  ) {
    this.dir = path.resolve(dir)
    this.filePath = path.join(this.dir, ABOUT_YOU_FILENAME)
  }

  /**
   * Read `you.md` from disk (running the one-time legacy `memory/you/*.md`
   * migration first when `you.md` does not yet exist) and refresh the cache.
   * Returns `''` when the file does not exist.
   */
  async read(): Promise<string> {
    await this.migrateIfNeeded()
    try {
      const text = await fs.readFile(this.filePath, 'utf8')
      this.cache = text
      return text
    } catch (err) {
      if (isMissing(err)) {
        this.cache = ''
        return ''
      }
      console.warn(`[squad] couldn't read ${this.filePath}:`, err)
      return this.cache
    }
  }

  /**
   * Synchronous snapshot for prompt builders that can't await (e.g. Hub thread
   * steers). Refreshes in the background so hand edits show up on the next turn.
   */
  readCached(): string {
    if (!this.inFlightRead) {
      this.inFlightRead = this.read().finally(() => {
        this.inFlightRead = null
      })
    }
    return this.cache
  }

  /**
   * Ensure `you.md` exists on disk (migrating legacy `memory/you/*.md` if
   * present, or creating the `# About you` starter file lazily) and return its path.
   */
  async ensureFile(): Promise<string> {
    return this.serial(async () => {
      await this.migrateIfNeededUnlocked()
      try {
        const text = await fs.readFile(this.filePath, 'utf8')
        this.cache = text
        return this.filePath
      } catch (err) {
        if (!isMissing(err)) throw err
      }
      await atomicWriteFile(this.filePath, ABOUT_YOU_STARTER)
      this.cache = ABOUT_YOU_STARTER
      return this.filePath
    })
  }

  /**
   * Atomically apply an approved `doc-edit` to `you.md`, creating the starter
   * file lazily for `append` when missing, updating the cache, and notifying
   * listeners.
   */
  async applyEdit(edit: MarkdownDocEdit): Promise<string> {
    return this.serial(async () => {
      await this.migrateIfNeededUnlocked()
      let current: string
      try {
        current = await fs.readFile(this.filePath, 'utf8')
      } catch (err) {
        if (!isMissing(err)) throw err
        current = edit.op === 'append' ? ABOUT_YOU_STARTER : ''
      }
      const { next } = applyMarkdownEdit(current, edit, {
        targetLabel: ABOUT_YOU_FILENAME,
        drift: true
      })
      await atomicWriteFile(this.filePath, next)
      this.cache = next
      this.onWrite?.()
      return next
    })
  }

  private migrateIfNeeded(): Promise<void> {
    if (this.migrationChecked) return Promise.resolve()
    return this.serial(() => this.migrateIfNeededUnlocked())
  }

  private async migrateIfNeededUnlocked(): Promise<void> {
    if (this.migrationChecked) return
    this.migrationChecked = true
    try {
      await fs.access(this.filePath)
      return
    } catch (err) {
      if (!isMissing(err)) {
        console.warn(`[squad] couldn't check ${this.filePath}:`, err)
        return
      }
    }

    const legacyDir = path.join(this.dir, 'memory', 'you')
    let names: string[]
    try {
      names = (await fs.readdir(legacyDir))
        .filter((n) => n.endsWith('.md') && !n.startsWith('.'))
        .sort()
    } catch (err) {
      if (!isMissing(err)) {
        console.warn(`[squad] couldn't list legacy memory/you dir:`, err)
      }
      return
    }
    if (names.length === 0) return

    const notes: LegacyYouNote[] = []
    for (const name of names) {
      const file = path.join(legacyDir, name)
      try {
        const [raw, stat] = await Promise.all([fs.readFile(file, 'utf8'), fs.stat(file)])
        const { data, content } = parseFrontmatter(raw)
        const trimmedBody = normalizeNewlines(content).trim()
        let summary = typeof data.summary === 'string' ? oneLine(data.summary) : ''
        let body = trimmedBody
        if (!summary) {
          if (!trimmedBody) continue
          const [first, ...rest] = trimmedBody.split('\n')
          summary = oneLine(first)
          body = rest.join('\n').trim()
        }
        if (!summary) continue
        notes.push({
          name,
          summary,
          body,
          createdAt: legacyTime(data.createdAt, stat.mtimeMs)
        })
      } catch (err) {
        console.warn(`[squad] skipping unreadable legacy memory file ${name}:`, err)
      }
    }
    if (notes.length === 0) return

    notes.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))
    const bullets = notes.map((n) => {
      if (!n.body) return `- ${n.summary}`
      const indented = n.body
        .split('\n')
        .map((line) => (line ? `  ${line}` : ''))
        .join('\n')
      return `- ${n.summary}\n${indented}`
    })
    const migrated = `${ABOUT_YOU_STARTER}${bullets.join('\n')}\n`
    await atomicWriteFile(this.filePath, migrated)
    this.cache = migrated
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn)
    this.queue = next.catch(() => undefined) // caller receives the rejection; queue keeps moving
    return next
  }
}
