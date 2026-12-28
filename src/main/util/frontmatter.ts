/**
 * Leading `---` YAML frontmatter for git-tracked markdown. Replaces gray-matter, whose js-yaml v3
 * dragged in a whole JavaScript parser. Matches gray-matter's output byte for byte, so app
 * rewrites don't churn in git. No excerpts, custom delimiters or language tags.
 */
import yaml from 'js-yaml'

export interface Frontmatter {
  data: Record<string, unknown>
  content: string
}

const OPEN = '---'
const CLOSE = '\n---'

/**
 * js-yaml v3 quoted any plain scalar with flow indicators or `:` (gray-matter wrote `title: 'A,
 * B'`); v4 writes `title: A, B`. This dump-only type restores v3's quoting so rewritten files stay
 * diff-free.
 */
const V3_QUOTED = new yaml.Type('tag:kleron/v3-quoted', {
  kind: 'scalar',
  resolve: (s: string) => /[,[\]{}:]/.test(s)
})
const DUMP_SCHEMA = yaml.DEFAULT_SCHEMA.extend({ implicit: [V3_QUOTED] })

/**
 * The YAML schema to load and dump with. Kanban, wiki and prose use the default, with
 * v3-compatible quoting on dump. The project model passes `yaml.CORE_SCHEMA`, so an unquoted
 * `1203-11-02` stays a string instead of loading as a `Date`, and dumps back unquoted.
 */
export interface FrontmatterOptions {
  schema?: yaml.Schema
}

export function parse(raw: string, opts: FrontmatterOptions = {}): Frontmatter {
  const str = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  if (!str.startsWith(OPEN) || str[OPEN.length] === '-') return { data: {}, content: str }

  const rest = str.slice(OPEN.length)
  const close = rest.indexOf(CLOSE)
  const block = close === -1 ? rest : rest.slice(0, close)

  let data: Record<string, unknown> = {}
  if (block.replace(/^\s*#[^\n]+/gm, '').trim() !== '') {
    const loaded = yaml.load(block, opts.schema ? { schema: opts.schema } : undefined)
    if (loaded && typeof loaded === 'object' && !Array.isArray(loaded)) {
      data = loaded as Record<string, unknown>
    }
  }

  let content = close === -1 ? '' : rest.slice(close + CLOSE.length)
  if (content[0] === '\r') content = content.slice(1)
  if (content[0] === '\n') content = content.slice(1)
  return { data, content }
}

/** Render `data` as a frontmatter block above `content`; the output always ends in a newline. */
export function stringify(
  content: string,
  data: Record<string, unknown>,
  opts: FrontmatterOptions = {}
): string {
  const block = yaml.dump(data, { schema: opts.schema ?? DUMP_SCHEMA }).trim()
  const head = block === '{}' ? '' : `${OPEN}\n${block}\n${OPEN}\n`
  return head + (content.endsWith('\n') ? content : `${content}\n`)
}
