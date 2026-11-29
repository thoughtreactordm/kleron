import fs from 'fs'
import path from 'path'
import {
  PROSE_MARKDOWN_RE,
  PROSE_MAX_DOC_BYTES,
  PROSE_SEARCH_LIMIT,
  type ProseDocListing,
  type ProseRef,
  type ProseSearchResult
} from '../../shared/prose'
import { scoreTextMatch, searchTerms } from '../../shared/textSearch'

/** A pinned folder resolved to disk. */
export interface ProseSearchPin {
  id: string
  ref: ProseRef
  /** Absolute path of the pin's workspace folder. */
  rootPath: string
  /** Absolute path of the pinned folder itself. */
  path: string
}

/**
 * Scored title + content search over the markdown under every pin, with the
 * Wiki's scoring (WS27-7). A doc under nested pins is credited to the innermost
 * one. `isStale` is polled between directories and files; once it turns true
 * the walk stops and the search resolves to null.
 */
export async function searchProsePins(
  pins: ProseSearchPin[],
  query: string,
  isStale: () => boolean = () => false
): Promise<ProseSearchResult[] | null> {
  const terms = searchTerms(query)
  if (!terms.length) return []
  const seen = new Set<string>()
  const results: ProseSearchResult[] = []
  const innermostFirst = [...pins].sort((a, b) => b.path.length - a.path.length)
  for (const pin of innermostFirst) {
    for await (const file of markdownUnder(pin.path, isStale)) {
      if (seen.has(file)) continue
      seen.add(file)
      const doc = await readDoc(file)
      if (isStale()) return null
      if (!doc) continue
      const { score, excerpt } = scoreTextMatch(doc, terms)
      if (score <= 0) continue
      const relPath = path.relative(pin.rootPath, file).split(path.sep).join('/')
      results.push({
        pinId: pin.id,
        ref: { rootId: pin.ref.rootId, relPath },
        path: file,
        title: doc.title,
        score,
        excerpt
      })
    }
  }
  if (isStale()) return null
  return results
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, PROSE_SEARCH_LIMIT)
}

/**
 * The markdown docs under `dir` for a folder context card (WS27-9): the first
 * `limit` that fit the size cap, plus counts of what was left out.
 */
export async function listProseDocs(dir: string, limit: number): Promise<ProseDocListing> {
  const listing: ProseDocListing = { paths: [], total: 0, oversized: 0 }
  for await (const file of markdownUnder(dir, () => false)) {
    const stat = await fs.promises.stat(file).catch(() => null) // file vanished since the directory walk: skip it
    if (!stat) continue
    if (stat.size > PROSE_MAX_DOC_BYTES) {
      listing.oversized++
      continue
    }
    listing.total++
    if (listing.paths.length < limit) listing.paths.push(file.split(path.sep).join('/'))
  }
  return listing
}

/** Markdown files under `dir`, skipping hidden folders, node_modules and symlinks. */
async function* markdownUnder(dir: string, isStale: () => boolean): AsyncGenerator<string> {
  if (isStale()) return
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch {
    // gone or unreadable: the navigator already shows that
    return
  }
  for (const entry of entries) {
    const child = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && entry.name !== 'node_modules') {
        yield* markdownUnder(child, isStale)
      }
    } else if (entry.isFile() && PROSE_MARKDOWN_RE.test(entry.name)) {
      yield child
    }
  }
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const FRONTMATTER_TITLE_RE = /^title:[ \t]*(.+?)[ \t]*$/m
const HEADING_RE = /^#{1,2}[ \t]+(.+?)[ \t#]*$/m

async function readDoc(
  file: string
): Promise<{ title: string; name: string; body: string } | null> {
  let text: string
  try {
    const stat = await fs.promises.stat(file)
    if (stat.size > PROSE_MAX_DOC_BYTES) return null
    text = await fs.promises.readFile(file, 'utf8')
  } catch {
    // doc deleted or unreadable mid-search: leave it out of the results
    return null
  }
  const front = text.match(FRONTMATTER_RE)
  const body = front ? text.slice(front[0].length) : text
  const name = path.basename(file)
  const fmTitle = front?.[1].match(FRONTMATTER_TITLE_RE)?.[1].replace(/^(['"])(.*)\1$/, '$2')
  return { title: proseDocTitle(fmTitle, body, name), name, body }
}

/** A doc's title: its front-matter `title`, else its first heading, else its file name. */
export function proseDocTitle(fmTitle: string | undefined, body: string, name: string): string {
  return fmTitle || body.match(HEADING_RE)?.[1] || name.replace(PROSE_MARKDOWN_RE, '')
}
