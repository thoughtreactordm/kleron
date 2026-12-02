// familiar/connectors/render.ts — chat app text (spec-familiar-connectors §4):
// escaping and formatting, and fitting a message to Discord's limits. Outside
// text (PR titles, ticket text, commit messages, agent words) is escaped so it
// can't format, link or mention anything. Electron-free.

import type { OutboundMessage } from './types'

/** Discord's message limit; the adapter clips too, but by then the tail is gone. */
export const MESSAGE_LIMIT = 2000
/** Room for the owner mention the adapter puts in front (`<@` + a 20-digit id + `> `). */
const MENTION_RESERVE = 24
/** Discord's embed description limit, for one block of prose. */
export const PROSE_LIMIT = 4096
/** Discord's limit on all of a message's embed text together, kept under with room to spare. */
export const PROSE_TOTAL_LIMIT = 5800
/** Discord's embeds per message. */
const PROSE_BLOCKS = 10

// ── Escaping (§4) ─────────────────────────────────────────────────────────────

/**
 * Text from outside, made inert for Discord: markdown, links, headings, quotes
 * and spoilers are backslash-escaped, and every `@` gets a zero-width space so
 * `@everyone` and `<@id>` neither ping nor render as mentions.
 */
export function escapeText(text: string): string {
  return text.replace(/[\\*_~`|>#\-[\]()<]/g, '\\$&').replace(/@/g, '@\u200b')
}

/** Code spans and fences: left as written, since nothing inside them renders. */
const CODE = /(```[\s\S]*?```|`[^`\n]+`)/g

/**
 * Text the Familiar wrote, kept as markdown (bold, italics, code, lists,
 * headings, quotes) with the parts that could mislead made inert: a masked
 * link `[text](url)` shows its real address as `text (<url>)`, `<` can't open
 * a mention, channel or emoji tag, and every `@` gets a zero-width space.
 * Code is left alone. Outside text the Familiar quotes still goes through
 * `escapeText` where it's known to be outside (titles, approvals, status).
 */
export function formatText(text: string): string {
  return text
    .split(CODE)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/<(?!https?:\/\/)/g, '\\<')
            .replace(/@/g, '@​')
            .replace(
              /\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?[^)\n]*\)/g,
              (_, label: string, url: string) =>
                label.trim() && label.trim() !== url ? `${label} (<${url}>)` : `<${url}>`
            )
    )
    .join('')
}

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text
  // Never leave half an escape at the cut.
  return `${text.slice(0, Math.max(0, limit - 1)).replace(/\\+$/, '')}…`
}

/** Prose clipped to `limit`, closing a code fence the cut left open. */
function clipProse(text: string, limit: number): string {
  if (text.length <= limit) return text
  const cut = clip(text, limit - 4)
  return (cut.match(/```/g)?.length ?? 0) % 2 ? `${cut}\n\`\`\`` : cut
}

/** Prose blocks within Discord's per-embed, per-message and total limits. */
function fitProse(prose: string[]): string[] {
  const out: string[] = []
  let left = PROSE_TOTAL_LIMIT
  for (const block of prose.slice(0, PROSE_BLOCKS)) {
    if (left < 16) break
    const fitted = clipProse(block, Math.min(PROSE_LIMIT, left))
    out.push(fitted)
    left -= fitted.length
  }
  return out
}

/** The message's text as the adapter will join it: bold title, then the lines. */
function length(msg: OutboundMessage): number {
  return [`**${msg.title}**`, ...msg.lines].join('\n').length
}

/**
 * Clip the longest lines until the message fits Discord's limit with room for
 * the mention, so the closing lines ("Full brief in Kleron", the count) survive.
 */
export function fit(msg: OutboundMessage): OutboundMessage {
  const budget = MESSAGE_LIMIT - MENTION_RESERVE
  const lines = [...msg.lines]
  let title = clip(msg.title, 200)
  for (let i = 0; i < 16; i++) {
    const over = length({ ...msg, title, lines }) - budget
    if (over <= 0) break
    const longest = lines.reduce((best, l, j) => (l.length > lines[best].length ? j : best), 0)
    if (!lines.length || lines[longest].length <= over + 1) {
      // No one line can absorb it: fall back to clipping the whole text.
      if (lines.length) lines.splice(longest, 1)
      else title = clip(title, budget - 4)
      continue
    }
    lines[longest] = clip(lines[longest], lines[longest].length - over)
  }
  return { ...msg, title, lines, ...(msg.prose?.length ? { prose: fitProse(msg.prose) } : {}) }
}

/**
 * Text the Familiar wrote, formatted (`formatText`) and split into blocks of
 * at most `limit` characters, one message each, on paragraph boundaries. A
 * code fence stays in one block when it fits; a paragraph too long for a
 * block splits at its lines, and a line too long at the limit.
 */
export function splitProse(text: string, limit = PROSE_LIMIT): string[] {
  const paragraphs: string[] = []
  for (const para of text.trim().split(/\n{2,}/)) {
    const last = paragraphs.length - 1
    // Inside an open fence a blank line is part of the code.
    if (last >= 0 && (paragraphs[last].match(/```/g)?.length ?? 0) % 2) {
      paragraphs[last] += `\n\n${para}`
    } else if (para.trim()) {
      paragraphs.push(para)
    }
  }
  const blocks: string[] = []
  let current = ''
  const push = (piece: string, joiner: string): void => {
    if (current && current.length + joiner.length + piece.length <= limit) {
      current += joiner + piece
      return
    }
    if (current) blocks.push(current)
    current = piece
  }
  for (const para of paragraphs) {
    const formatted = formatText(para)
    if (formatted.length <= limit) {
      push(formatted, '\n\n')
      continue
    }
    for (const [i, line] of formatted.split('\n').entries()) {
      for (let at = 0; at < Math.max(line.length, 1); at += limit) {
        push(line.slice(at, at + limit), at === 0 ? (i === 0 ? '\n\n' : '\n') : '')
      }
    }
  }
  if (current) blocks.push(current)
  return blocks
}

/** `14:02`, local time: for an edited message's outcome line. */
export function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}
