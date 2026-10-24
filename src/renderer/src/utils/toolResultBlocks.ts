/**
 * Split a tool result into typed display blocks — JSON trees, line-numbered
 * code, harness notes, persisted-output stubs, plain text. Pure and
 * deterministic; ToolResultBody.vue renders the blocks.
 */
import { stripAnsi } from '@shared/stripAnsi'
import { languageFromExt } from './languageFromExt'
import { toolCategory, kleronOp } from './toolPartUi'

export type ResultBlock =
  | { kind: 'json'; value: unknown; label?: string }
  | { kind: 'code'; code: string; language: string; firstLine: number; label?: string }
  | { kind: 'text'; text: string; label?: string; error?: boolean }
  /** Harness metadata (e.g. `<system-reminder>`) — shown collapsed, de-emphasised. */
  | { kind: 'note'; text: string; label: string }
  /** Claude's `<persisted-output>` stub: the full output lives in a file. */
  | { kind: 'persisted'; size?: string; path?: string; preview: ResultBlock[] }

export interface ResultContext {
  toolName: string
  toolInput?: Record<string, unknown>
  /** Content was clipped upstream; a JSON parse failure is expected, not malformed. */
  truncated?: boolean
}

/**
 * Wrapper tags we lift into their own blocks. Only custom-element-style names
 * (containing `-` or `_`) qualify, so file contents that happen to start with
 * `<template>` or `<div>` are never mistaken for harness structure.
 */
const SECTION_TAG = /^<([a-z][a-z0-9]*[-_][a-z0-9_-]*)>\n?([\s\S]*?)\n?<\/\1>/i
const TRAILING_SECTION_TAG = /<([a-z][a-z0-9]*[-_][a-z0-9_-]*)>\n?([\s\S]*?)\n?<\/\1>$/i

const NOTE_TAGS = new Set(['system-reminder'])
const ERROR_TAGS = new Set(['tool_use_error'])

/**
 * Claude's plain-text form of the persisted-output stub, used for oversized
 * MCP results: `Error: result (N characters …) exceeds maximum allowed tokens.
 * Output has been saved to <path>` — no tag, no preview.
 */
const OVERSIZED_ERROR =
  /^Error: result \(([^)]+)\) exceeds maximum allowed tokens\. Output has been saved to ([^\n]+?)\.?(?:\n|$)/

/** `cat -n` style lines (`     12\tcode`), as Claude's Read returns them. */
const NUMBERED_LINE = /^\s*(\d+)\t(.*)$/

export function parseToolResult(content: string, ctx: ResultContext): ResultBlock[] {
  const leading: ResultBlock[] = []
  const trailing: ResultBlock[] = []
  let body = content.trim()

  // Peel wrapper sections off both ends; whatever is left is the body proper.
  for (let m = SECTION_TAG.exec(body); m; m = SECTION_TAG.exec(body)) {
    leading.push(...sectionBlocks(m[1], m[2], ctx))
    body = body.slice(m[0].length).trim()
  }
  for (let m = TRAILING_SECTION_TAG.exec(body); m; m = TRAILING_SECTION_TAG.exec(body)) {
    trailing.unshift(...sectionBlocks(m[1], m[2], ctx))
    body = body.slice(0, m.index).trim()
  }

  return [...leading, ...(body ? bodyBlocks(body, ctx) : []), ...trailing]
}

function sectionBlocks(tag: string, inner: string, ctx: ResultContext): ResultBlock[] {
  const name = tag.toLowerCase()
  if (NOTE_TAGS.has(name)) return [{ kind: 'note', text: inner.trim(), label: humanize(name) }]
  if (ERROR_TAGS.has(name)) return [{ kind: 'text', text: inner.trim(), error: true }]
  if (name === 'persisted-output') return [persistedBlock(inner, ctx)]
  // Unknown structured section (e.g. `<structured-data>`): parse its contents
  // and label the first resulting block with the tag.
  const blocks = parseToolResult(inner, ctx)
  if (blocks[0] && blocks[0].kind !== 'note' && blocks[0].kind !== 'persisted') {
    blocks[0] = { ...blocks[0], label: blocks[0].label ?? humanize(name) }
  }
  return blocks
}

function persistedBlock(inner: string, ctx: ResultContext): ResultBlock {
  const size = /Output too large \(([^)]+)\)/.exec(inner)?.[1]
  const path = /saved to:\s*(\S+)/.exec(inner)?.[1]
  const previewAt = inner.search(/Preview \([^)]*\):\n/)
  const preview =
    previewAt >= 0
      ? parseToolResult(inner.slice(inner.indexOf('\n', previewAt) + 1), {
          ...ctx,
          // The preview is a prefix of the real output by definition.
          truncated: true
        })
      : []
  return { kind: 'persisted', size, path, preview }
}

function bodyBlocks(body: string, ctx: ResultContext): ResultBlock[] {
  const oversized = OVERSIZED_ERROR.exec(body)
  if (oversized) return [{ kind: 'persisted', size: oversized[1], path: oversized[2], preview: [] }]

  const json = parseJson(body)
  if (json !== undefined) {
    if (
      kleronOp(ctx.toolName) === 'delegate_await' &&
      json &&
      typeof json === 'object' &&
      !Array.isArray(json)
    ) {
      const obj = json as Record<string, unknown>
      // The fact row already carries status, model, duration and cost, so an
      // empty reply or a missing field leaves no body rather than a JSON tree.
      if (obj.success === false) {
        return typeof obj.error === 'string' && obj.error
          ? [{ kind: 'text', text: obj.error, error: true }]
          : []
      }
      if (typeof obj.success === 'boolean') {
        return typeof obj.result === 'string' && obj.result
          ? [{ kind: 'text', text: obj.result }]
          : []
      }
    }
    return [{ kind: 'json', value: json }]
  }
  // JSON-shaped but unparseable means clipped — by the `truncated` flag, or by
  // the old 500-char cap on results persisted before the flag existed. Still
  // highlight it as JSON rather than dropping to plain text.
  if (/^[[{]\s*["[{\]}]/.test(body)) {
    return [{ kind: 'code', code: body, language: 'json', firstLine: 1 }]
  }

  const numbered = numberedCode(body)
  if (numbered) return [{ ...numbered, language: languageFor(ctx) }]

  if (toolCategory(ctx.toolName) === 'read' && languageFor(ctx) !== 'plaintext') {
    return [{ kind: 'code', code: body, language: languageFor(ctx), firstLine: 1 }]
  }

  return [{ kind: 'text', text: stripAnsi(body) }]
}

function parseJson(text: string): unknown {
  if (!/^[[{]/.test(text)) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Strip a `cat -n` gutter when every non-blank line carries one, keeping the start line. */
function numberedCode(text: string): { kind: 'code'; code: string; firstLine: number } | null {
  const lines = text.split('\n')
  let firstLine: number | null = null
  const code: string[] = []
  for (const line of lines) {
    const m = NUMBERED_LINE.exec(line)
    if (!m) {
      if (line.trim() === '') {
        code.push('')
        continue
      }
      return null
    }
    firstLine ??= Number(m[1])
    code.push(m[2])
  }
  return firstLine === null ? null : { kind: 'code', code: code.join('\n'), firstLine }
}

/**
 * Language hint from the tool's file path. Falls back to the bare extension
 * (`yaml`, `sh`, …) so the renderer can still match a Shiki grammar or alias;
 * `plaintext` when there's no path at all.
 */
function languageFor(ctx: ResultContext): string {
  const path = ctx.toolInput?.file_path ?? ctx.toolInput?.path ?? ctx.toolInput?.AbsolutePath
  if (typeof path !== 'string') return 'plaintext'
  const lang = languageFromExt(path)
  if (lang !== 'plaintext') return lang
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]
  return ext?.toLowerCase() ?? 'plaintext'
}

function humanize(tag: string): string {
  const words = tag.replace(/[-_]+/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
