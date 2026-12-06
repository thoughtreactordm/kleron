/**
 * The small glob dialect `model.json` sources use: `*` and `?` within one path
 * segment, and `**` across segments. Patterns are project-root-relative with
 * `/` separators. No braces, classes or negation.
 */
import fs from 'fs/promises'
import path from 'path'

export interface CompiledGlob {
  /** The leading segments with no glob characters: the folder to walk. */
  base: string
  /** Whether the walk must descend below `base`. */
  recursive: boolean
  /** Tests a project-root-relative path with `/` separators. */
  matches(relPath: string): boolean
}

const GLOB_CHARS = /[*?]/

export function compileGlob(pattern: string): CompiledGlob {
  const segments = pattern.split('/').filter((s) => s !== '' && s !== '.')
  const firstGlob = segments.findIndex((s) => GLOB_CHARS.test(s))
  const baseSegments = firstGlob === -1 ? segments.slice(0, -1) : segments.slice(0, firstGlob)
  const rest = segments.slice(baseSegments.length)
  let source = ''
  segments.forEach((seg, i) => {
    const last = i === segments.length - 1
    if (seg === '**') {
      source += last ? '.*' : '(?:[^/]+/)*'
      return
    }
    source += seg
      .split('')
      .map((ch) =>
        ch === '*' ? '[^/]*' : ch === '?' ? '[^/]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      )
      .join('')
    if (!last) source += '/'
  })
  const re = new RegExp(`^${source}$`)
  return {
    base: baseSegments.join('/'),
    recursive: rest.length > 1 || rest.includes('**'),
    matches: (rel) => re.test(rel)
  }
}

/** Folders a walk never enters: VCS metadata and installed packages. */
const SKIPPED_DIRS = new Set(['.git', 'node_modules'])

/** Hard cap on the files one source lists, so a mistaken `**` can't stall main. */
export const MAX_SOURCE_FILES = 10_000

/**
 * The project-root-relative files under `root` that match `glob`, sorted.
 * `truncated` is set when the walk hit {@link MAX_SOURCE_FILES}.
 */
export async function listGlob(
  root: string,
  glob: CompiledGlob
): Promise<{ files: string[]; truncated: boolean }> {
  const files: string[] = []
  let truncated = false
  const walk = async (relDir: string, depth: number): Promise<void> => {
    let entries: import('fs').Dirent[]
    try {
      entries = await fs.readdir(path.join(root, relDir), { withFileTypes: true })
    } catch (err) {
      // A missing source folder lists as empty; the type reports no records.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
      throw err
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      if (truncated) return
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (glob.recursive && depth < 32 && !SKIPPED_DIRS.has(entry.name)) {
          await walk(rel, depth + 1)
        }
      } else if (entry.isFile() && glob.matches(rel)) {
        if (files.length >= MAX_SOURCE_FILES) {
          truncated = true
          return
        }
        files.push(rel)
      }
    }
  }
  await walk(glob.base, 0)
  return { files, truncated }
}
