// ---------------------------------------------------------------------------
// markdown-it object-reference plugin (spec-familiar-sidekick §4.7)
// ---------------------------------------------------------------------------
// Turns the things Familiar names in its text into icon chips: files, wiki
// docs, kanban cards, artifacts, delegate jobs, runs, requests and tools.
//
// Two ways in:
// - Auto-detected forms in prose and inline code: workspace-relative paths,
//   `[[doc]]` wikilinks, board static ids (`WS31-12`, only for the board's
//   real workstream tags), card and artifact ids the board and artifact store
//   know, delegate job ids (`dlg-k3f9-3`) and tool names (`kleron_*`, `mcp__s__t`,
//   and an agent's built-in tools in backticks).
// - Explicit `kleron://<kind>/<target>` links for anything else or ambiguous.
//   They render as chips and never navigate the window.
//
// Chips are plain spans carrying `data-ref-kind` / `data-ref-target`; the
// surface showing them (FamiliarMarkdown.vue) delegates clicks and drags off
// those attributes, as chat does for `.chat-file-ref`. What is "known" is
// threaded through markdown-it's `env`, so rendering stays synchronous.
// ---------------------------------------------------------------------------

import type MarkdownIt from 'markdown-it'
import type StateCore from 'markdown-it/lib/rules_core/state_core.mjs'
import type Token from 'markdown-it/lib/token.mjs'
import { buildIcon, getIcon } from '@iconify/vue'
import { FILE_REF_RE, type FileRefChip } from './markdownFileRef'
import { labelFor, type ParsedWikilink } from './markdownWikilink'

export type ObjectRefKind =
  'file' | 'doc' | 'card' | 'artifact' | 'delegate' | 'run' | 'request' | 'tool'

/** One icon per kind; the attachment chips use the same ones. */
export const OBJECT_REF_ICONS: Readonly<Record<ObjectRefKind, string>> = {
  file: 'i-tabler-file',
  doc: 'i-tabler-book',
  card: 'i-tabler-layout-kanban',
  artifact: 'i-tabler-category',
  delegate: 'i-tabler-robot',
  run: 'i-tabler-player-play',
  request: 'i-tabler-message',
  tool: 'i-tabler-tool'
}

/** The kinds a `kleron://` link may name. Tools are detected, never linked. */
const LINK_KINDS: ReadonlySet<ObjectRefKind> = new Set([
  'file',
  'doc',
  'card',
  'artifact',
  'delegate',
  'run',
  'request'
])

/** What the renderer knows, so only real ids become chips. */
export interface ObjectRefIndex {
  /** The board's workstream tags (`WS31`): `UTF-8` never matches. */
  tags: readonly string[]
  /** Static id (`WS31-12`) or task id → the card's task id and title. */
  cards: ReadonlyMap<string, { taskId: string; title: string }>
  /** Artifact id → its title. */
  artifacts: ReadonlyMap<string, string>
}

/** The markdown-it `env` this plugin reads. */
export interface ObjectRefEnv {
  objectRefs?: ObjectRefIndex
  /** The run the text belongs to: a delegate job chip opens it (its Timeline holds the job). */
  runId?: string
  [key: string]: unknown
}

export interface ObjectRef {
  kind: ObjectRefKind
  /** What a click opens: a path, doc name, card or artifact id, job id, tool name. */
  target: string
  line?: number
}

/** A reference found in a run of text, as offsets into it. */
export interface FoundRef {
  start: number
  end: number
  ref: ObjectRef
}

const EMPTY_INDEX: ObjectRefIndex = { tags: [], cards: new Map(), artifacts: new Map() }

/**
 * An agent's built-in tools, matched only inside backticks: as bare words
 * they're ordinary English ("Read the spec").
 */
export const BUILTIN_TOOLS: ReadonlySet<string> = new Set([
  // Claude Code
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'Bash',
  'Grep',
  'Glob',
  'LS',
  'WebFetch',
  'WebSearch',
  'Task',
  'Agent',
  'TodoWrite',
  'Skill',
  'ToolSearch',
  // Codex
  'apply_patch',
  'update_plan',
  'view_image'
])

const TOOL_SOURCE = String.raw`kleron_[a-z0-9_]+|mcp__[\w-]+?__[\w-]+`
const TOOL_RE = new RegExp(`^(?:${TOOL_SOURCE})$`)
/** `dlg-<boot>-<n>`; chats stored before ids carried the boot marker hold `dlg-<n>`. */
const DELEGATE_SOURCE = String.raw`dlg-(?:[a-z0-9]{4}-)?\d+`
/** A ULID (26 Crockford chars), with an artifact's `-slug` after it when it is one. */
const ULID_SOURCE = String.raw`[0-9A-Za-z]{26}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?`
/** A relative or rooted path with at least one separator; FILE_REF_RE has the last word. */
const PATH_SOURCE = String.raw`(?:\.{1,2}\/|\/)?[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z]+(?::\d+)?`

function escapeRe(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const patterns = new WeakMap<ObjectRefIndex, RegExp>()

/**
 * The prose pattern for one index. A match can't sit inside a longer word,
 * path or URL (`docs/WS31-12.md`, `COVID-19`), and may end a sentence.
 */
function patternFor(index: ObjectRefIndex): RegExp {
  let re = patterns.get(index)
  if (re) return re
  const tags = [...index.tags].sort((a, b) => b.length - a.length).map(escapeRe)
  const alts = [
    `(?<path>${PATH_SOURCE})`,
    ...(tags.length ? [`(?<sid>(?:${tags.join('|')})-\\d+)`] : []),
    `(?<dlg>${DELEGATE_SOURCE})`,
    `(?<tool>${TOOL_SOURCE})`,
    `(?<ulid>${ULID_SOURCE})`
  ]
  re = new RegExp(String.raw`(?<![\w./:-])(?:${alts.join('|')})(?![\w/-]|\.\w)`, 'g')
  patterns.set(index, re)
  return re
}

function fileRef(text: string): ObjectRef | null {
  const m = FILE_REF_RE.exec(text)
  if (!m) return null
  return { kind: 'file', target: m[1], ...(m[2] ? { line: parseInt(m[2], 10) } : {}) }
}

/** What one matched word names, or null when it's just text. */
function classify(
  groups: Record<string, string | undefined>,
  index: ObjectRefIndex
): ObjectRef | null {
  if (groups.path) return fileRef(groups.path)
  // The pattern only has static ids for the board's own tags.
  if (groups.sid) return { kind: 'card', target: groups.sid }
  if (groups.dlg) return { kind: 'delegate', target: groups.dlg }
  if (groups.tool) return { kind: 'tool', target: groups.tool }
  const id = groups.ulid
  if (!id) return null
  if (index.artifacts.has(id)) return { kind: 'artifact', target: id }
  if (index.cards.has(id)) return { kind: 'card', target: id }
  return null
}

/** Every reference in a run of plain text, in order. Pure; exported for tests. */
export function findObjectRefs(text: string, index: ObjectRefIndex = EMPTY_INDEX): FoundRef[] {
  const re = patternFor(index)
  const found: FoundRef[] = []
  re.lastIndex = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const ref = m.groups ? classify(m.groups, index) : null
    if (ref) found.push({ start: m.index, end: m.index + m[0].length, ref })
  }
  return found
}

/**
 * What a whole inline code span names, or null. Backticks add the built-in
 * tools, which are too common as words to match in prose.
 */
export function codeObjectRef(code: string, index: ObjectRefIndex = EMPTY_INDEX): ObjectRef | null {
  const text = code.trim()
  if (BUILTIN_TOOLS.has(text) || TOOL_RE.test(text)) return { kind: 'tool', target: text }
  const [only] = findObjectRefs(text, index)
  return only && only.start === 0 && only.end === text.length ? only.ref : null
}

/**
 * A `kleron://<kind>/<target>` link, or null. A file target may carry a
 * `:line` or `#L<line>` suffix.
 */
export function parseKleronHref(href: string): ObjectRef | null {
  const m = /^kleron:\/\/([a-z]+)\/(.+)$/i.exec(href)
  if (!m) return null
  const kind = m[1].toLowerCase() as ObjectRefKind
  if (!LINK_KINDS.has(kind)) return null
  let target = m[2]
  try {
    target = decodeURIComponent(target)
  } catch {
    // Malformed escape: keep it as written.
  }
  if (kind !== 'file') return target ? { kind, target } : null
  const line = /(?::|#L?)(\d+)$/i.exec(target)
  const path = line ? target.slice(0, line.index) : target
  return path ? { kind, target: path, ...(line ? { line: parseInt(line[1], 10) } : {}) } : null
}

// ── Chip markup ────────────────────────────────────────────────────────────

/** Nuxt UI's soft neutral badge, inline in a line of text. */
const CHIP_CLASS =
  'familiar-ref inline-flex max-w-full items-center gap-1 rounded-sm bg-elevated px-1 align-middle text-[0.9em] leading-snug font-medium text-default ring ring-inset ring-accented'
const CHIP_ACTIVE_CLASS =
  'cursor-pointer hover:bg-accented/75 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary'
const ICON_CLASS = 'iconify size-[1.1em] shrink-0 text-muted'
const MONO_CLASS = 'font-mono text-[0.85em]'

const iconCache = new Map<string, string>()

/**
 * An icon from the registered collections as inline SVG (a chip lives in
 * v-html, so UIcon can't render it). Empty when the collection isn't loaded,
 * as in unit tests.
 */
export function iconSvg(name: string): string {
  const cached = iconCache.get(name)
  if (cached !== undefined) return cached
  const m = /^i-([a-z0-9]+)-(.+)$/.exec(name)
  const data = m ? getIcon(`${m[1]}:${m[2]}`) : null
  let svg = ''
  if (data) {
    const { attributes, body } = buildIcon(data, { height: '1em' })
    const attrs = Object.entries(attributes)
      .map(([k, v]) => `${k}="${v}"`)
      .join(' ')
    svg = `<svg xmlns="http://www.w3.org/2000/svg" class="${ICON_CLASS}" aria-hidden="true" ${attrs}>${body}</svg>`
  }
  iconCache.set(name, svg)
  return svg
}

function tooltipFor(ref: ObjectRef, title: string | undefined, env: ObjectRefEnv): string {
  const at = ref.line ? `${ref.target}:${ref.line}` : ref.target
  switch (ref.kind) {
    case 'file':
      return `Open ${at}`
    case 'doc':
      return `Open the wiki doc ${ref.target}`
    case 'card':
      return title ? `Open ${ref.target} · ${title}` : `Open card ${ref.target}`
    case 'artifact':
      return `Open the artifact ${title ?? ref.target}`
    case 'delegate':
      return env.runId
        ? `Delegate job ${ref.target}: open the run to see it in its Timeline`
        : `Delegate job ${ref.target}`
    case 'run':
      return `Open run ${ref.target}`
    case 'request':
      return 'Show the request in the feed'
    case 'tool':
      return ref.target.startsWith('mcp__')
        ? `MCP tool ${ref.target.split('__').slice(2).join('__')} on ${ref.target.split('__')[1]}`
        : `Tool ${ref.target}`
  }
}

/** Whether a click on the chip opens something. */
function opens(ref: ObjectRef, env: ObjectRefEnv): boolean {
  if (ref.kind === 'tool') return false
  if (ref.kind === 'delegate') return Boolean(env.runId)
  return true
}

/** Kinds a chip can drag into a chat as a context card. */
const DRAGGABLE: ReadonlySet<ObjectRefKind> = new Set(['file', 'doc', 'card', 'artifact'])

/**
 * The chip around a label. `mono` sets ids and paths in the code font. A file
 * chip keeps chat's `chat-file-ref` hooks, so `useFileRefPreview` opens it
 * and toggles its preview.
 */
export function objectRefChip(
  md: MarkdownIt,
  ref: ObjectRef,
  env: ObjectRefEnv,
  opts: { mono?: boolean } = {}
): FileRefChip {
  const esc = md.utils.escapeHtml
  const known =
    ref.kind === 'card'
      ? env.objectRefs?.cards.get(ref.target)?.title
      : ref.kind === 'artifact'
        ? env.objectRefs?.artifacts.get(ref.target)
        : undefined
  const tooltip = esc(tooltipFor(ref, known, env))
  const active = opens(ref, env)
  const cls = [
    CHIP_CLASS,
    active && CHIP_ACTIVE_CLASS,
    ref.kind === 'file' && 'chat-file-ref'
  ].filter(Boolean)
  const attrs = [
    `class="${cls.join(' ')}"`,
    `data-ref-kind="${ref.kind}"`,
    `data-ref-target="${esc(ref.target)}"`,
    ...(ref.kind === 'file'
      ? [`data-path="${esc(ref.target)}"`, ...(ref.line ? [`data-line="${ref.line}"`] : [])]
      : []),
    ...(active ? ['role="button"', 'tabindex="0"', `aria-description="${tooltip}"`] : []),
    ...(DRAGGABLE.has(ref.kind) ? ['draggable="true"'] : []),
    `data-tooltip="${tooltip}"`
  ]
  const label = `<span class="min-w-0 truncate${opts.mono ? ` ${MONO_CLASS}` : ''}">`
  return {
    open: `<span ${attrs.join(' ')}>${iconSvg(OBJECT_REF_ICONS[ref.kind])}${label}`,
    close: '</span></span>'
  }
}

/** The text a detected chip shows: an artifact's title when it's known, else the word as written. */
function detectedLabel(
  ref: ObjectRef,
  written: string,
  env: ObjectRefEnv
): { text: string; mono: boolean } {
  if (ref.kind === 'artifact') {
    const title = env.objectRefs?.artifacts.get(ref.target)
    if (title) return { text: title, mono: false }
  }
  return { text: written, mono: true }
}

// ── The plugin ─────────────────────────────────────────────────────────────

/**
 * Split each run of prose into text and `object_ref` tokens. A core rule, not
 * an inline one: markdown-it's text rule swallows a mid-sentence word before
 * an inline rule sees it. Link labels stay as written.
 */
function splitTextRefs(state: StateCore): void {
  const index = (state.env as ObjectRefEnv | undefined)?.objectRefs ?? EMPTY_INDEX
  for (const block of state.tokens) {
    if (block.type !== 'inline' || !block.children) continue
    let linkDepth = 0
    const out: Token[] = []
    for (const tok of block.children) {
      if (tok.type === 'link_open') linkDepth++
      else if (tok.type === 'link_close') linkDepth--
      if (tok.type !== 'text' || linkDepth > 0) {
        out.push(tok)
        continue
      }
      const found = findObjectRefs(tok.content, index)
      if (!found.length) {
        out.push(tok)
        continue
      }
      let pos = 0
      const text = (content: string): void => {
        const t = new state.Token('text', '', 0)
        t.content = content
        t.level = tok.level
        out.push(t)
      }
      for (const { start, end, ref } of found) {
        if (start > pos) text(tok.content.slice(pos, start))
        const t = new state.Token('object_ref', 'span', 0)
        t.content = tok.content.slice(start, end)
        t.meta = ref
        t.level = tok.level
        out.push(t)
        pos = end
      }
      if (pos < tok.content.length) text(tok.content.slice(pos))
    }
    block.children = out
  }
}

/**
 * markdown-it plugin: object-reference chips. Use after `fileRefPlugin` (with
 * its `chip` option set to {@link objectRefChip}) and `wikilinkPlugin`, so
 * this one's link and code renderers wrap theirs.
 */
export function objectRefPlugin(md: MarkdownIt): void {
  md.core.ruler.push('object_ref', splitTextRefs)

  md.renderer.rules['object_ref'] = (tokens, idx, _options, env: ObjectRefEnv) => {
    const token = tokens[idx]
    const ref = token.meta as ObjectRef
    const label = detectedLabel(ref, token.content, env)
    const { open, close } = objectRefChip(md, ref, env, { mono: label.mono })
    return `${open}${md.utils.escapeHtml(label.text)}${close}`
  }

  // `[[doc]]` as a doc chip, from wikilinkPlugin's own tokens.
  md.renderer.rules['wikilink'] = (tokens, idx, _options, env: ObjectRefEnv) => {
    const link = tokens[idx].meta as ParsedWikilink
    const { open, close } = objectRefChip(md, { kind: 'doc', target: link.target }, env)
    return `${open}${md.utils.escapeHtml(labelFor(link))}${close}`
  }

  const originalCode = md.renderer.rules['code_inline']
  md.renderer.rules['code_inline'] = (tokens, idx, options, env: ObjectRefEnv, self) => {
    const ref =
      (env?._fileRefLinkDepth as number) > 0
        ? null
        : codeObjectRef(tokens[idx].content, env?.objectRefs)
    // A path in backticks is the file-ref plugin's, already drawn as this chip.
    if (ref && ref.kind !== 'file') {
      const { open, close } = objectRefChip(md, ref, env, { mono: true })
      return `${open}${md.utils.escapeHtml(tokens[idx].content)}${close}`
    }
    if (originalCode) return originalCode(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }

  // `kleron://` links: a chip around the label, never an anchor.
  const originalOpen = md.renderer.rules['link_open']
  const originalClose = md.renderer.rules['link_close']
  md.renderer.rules['link_open'] = (tokens, idx, options, env: ObjectRefEnv, self) => {
    const token = tokens[idx]
    const ref = parseKleronHref(token.attrGet('href') ?? '')
    if (ref) {
      const { open, close } = objectRefChip(md, ref, env)
      token.meta = { ...(token.meta || {}), objectRefClose: close }
      // The file-ref renderers read this to leave the label's own paths as text.
      env._fileRefLinkDepth = ((env._fileRefLinkDepth as number) ?? 0) + 1
      return open
    }
    if (originalOpen) return originalOpen(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }
  md.renderer.rules['link_close'] = (tokens, idx, options, env: ObjectRefEnv, self) => {
    let openIdx = idx - 1
    for (let depth = 1; openIdx >= 0; openIdx--) {
      if (tokens[openIdx].type === 'link_close') depth++
      if (tokens[openIdx].type === 'link_open' && --depth === 0) break
    }
    const close = (tokens[openIdx]?.meta as { objectRefClose?: string } | undefined)?.objectRefClose
    if (close) {
      env._fileRefLinkDepth = Math.max(0, ((env._fileRefLinkDepth as number) ?? 1) - 1)
      return close
    }
    if (originalClose) return originalClose(tokens, idx, options, env, self)
    return self.renderToken(tokens, idx, options)
  }
}
