// Distill a chat (or one of its compaction checkpoints) into a wiki doc draft
// (spec-chat-compaction CC8). Pure: main runs the model call, the renderer
// shows the preview. The deterministic digest is the fallback when no model
// answers, so the action always gives the user something to edit.

import { normalizeWikiKey } from './wiki'
import type { ChatMessagePart, ChatMessageRole } from './chat'

/** What `chat:distillToWiki` takes. */
export interface ChatDistillInput {
  conversationId: string
  /** A stored (HTTP/Ollama) checkpoint: distill the chat up to it, with its summary. */
  checkpointId?: string
  /** A compaction divider row: distill the chat up to it, with its summary (CLI brands keep no checkpoint row). */
  dividerMessageId?: string
  /** An existing doc the draft will be appended to, so the model doesn't repeat it. */
  docSlug?: string
  /** A title or topic to steer the draft. */
  title?: string
}

/** What `chat:distillToWiki` answers: an editable draft, never written by main. */
export interface ChatDistillDraft {
  draft: string
  suggestedSlug: string
  suggestedTitle: string
  /** The model that wrote it; absent when the plain digest stood in. */
  model?: string
  /** True when no model answered and the draft is the plain digest. */
  fallback?: boolean
}

/** The message fields a distill reads. */
export interface DistillMessage {
  id: string
  role: ChatMessageRole
  content: string
  parts?: readonly ChatMessagePart[]
}

/** How long one message may run in the transcript. */
const MESSAGE_CHARS = 3_000
/** The whole transcript's budget; the newest talk wins when it is over. */
const TRANSCRIPT_CHARS = 60_000

function compactionSummaryOf(m: DistillMessage): string | undefined {
  for (const p of m.parts ?? []) {
    if (p.type === 'compaction-divider' && p.summary?.trim()) return p.summary.trim()
  }
  return undefined
}

/**
 * The messages a distill reads: the whole chat, or the chat up to and
 * including a divider (`upToMessageId`). Unknown ids read the whole chat.
 */
export function distillSlice<T extends { id: string }>(
  messages: readonly T[],
  upToMessageId?: string
): T[] {
  if (!upToMessageId) return [...messages]
  const at = messages.findIndex((m) => m.id === upToMessageId)
  return at < 0 ? [...messages] : messages.slice(0, at + 1)
}

/** The transcript the model reads: user and agent talk, plus earlier compaction summaries. */
export function distillTranscript(messages: readonly DistillMessage[]): string {
  const lines: string[] = []
  for (const m of messages) {
    if (m.role === 'system') {
      const summary = compactionSummaryOf(m)
      if (summary) lines.push(`[Earlier context was compacted. Its summary:]\n${summary}`)
      continue
    }
    const text = m.content.trim()
    if (!text) continue
    const clipped = text.length > MESSAGE_CHARS ? `${text.slice(0, MESSAGE_CHARS)}…` : text
    lines.push(`${m.role === 'user' ? 'User' : 'Agent'}: ${clipped}`)
  }
  // Keep the newest lines that fit.
  const kept: string[] = []
  let total = 0
  for (let i = lines.length - 1; i >= 0; i--) {
    total += lines[i].length + 2
    if (total > TRANSCRIPT_CHARS && kept.length) break
    kept.unshift(lines[i])
  }
  return kept.join('\n\n')
}

/** The prompt that turns a transcript into a wiki doc. */
export function distillPrompt(input: {
  transcript: string
  chatTitle: string
  checkpointSummary?: string
  titleHint?: string
  existingDoc?: { title: string; body: string }
}): string {
  const parts = [
    'You turn a conversation between a developer and an AI coding agent into a durable project wiki page.',
    'Keep only what will still matter in a month: decisions and why they were made, constraints, ' +
      'conventions, how things work, file paths and symbols that matter, and open questions.',
    'Drop chit-chat, dead ends that were abandoned, step-by-step tool output and anything only true for this session.',
    'Write GitHub-flavoured markdown. Start with one line `# <Title>` naming the topic (not "Summary" or "Chat"), ' +
      'then short `##` sections such as Decisions, How it works, Files, Open questions. Use only the sections that have content.',
    'No preamble, no closing remarks, no code fences around the whole page.'
  ]
  if (input.titleHint?.trim()) parts.push(`The page is about: ${input.titleHint.trim()}`)
  if (input.existingDoc) {
    parts.push(
      `The page will be appended to the existing wiki doc "${input.existingDoc.title}" below. ` +
        'Write only what it does not already say, still starting with a `# <Title>` line for the new part.',
      '--- existing doc ---',
      input.existingDoc.body.slice(0, 8_000)
    )
  }
  if (input.checkpointSummary) {
    parts.push(
      'Focus on the context captured at this compaction checkpoint; its summary is:',
      input.checkpointSummary
    )
  }
  parts.push(`--- conversation "${input.chatTitle}" ---`, input.transcript)
  return parts.join('\n\n')
}

/** Strip a fence the model wrapped the whole page in. */
function unfence(text: string): string {
  const m = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```\s*$/.exec(text.trim())
  return m ? m[1] : text.trim()
}

/** Split a model's page into its `# Title` and the body below it. */
export function parseDistillDraft(
  text: string,
  fallbackTitle: string
): { title: string; body: string } {
  const page = unfence(text)
  const m = /^#\s+(.+)\n?/.exec(page)
  if (!m) return { title: fallbackTitle, body: page }
  return { title: m[1].trim() || fallbackTitle, body: page.slice(m[0].length).trim() }
}

/** A wiki filename for a title (what the wiki would derive itself). */
export function suggestWikiSlug(title: string): string {
  return normalizeWikiKey(title) || 'untitled'
}

/**
 * An existing doc's body with the draft added as a new `##` section at the
 * end; the draft's own headings drop a level so they nest under it.
 */
export function appendWikiSection(body: string, heading: string, draft: string): string {
  const nested = draft.trim().replace(/^(#{1,5}) /gm, '#$1 ')
  const section = `## ${heading.trim()}\n\n${nested}`
  return body.trim() ? `${body.trimEnd()}\n\n${section}\n` : `${section}\n`
}

const PATH_RE = /(?:^|[\s`'"(])((?:[\w.-]+\/)+[\w.-]+\.[a-z0-9]{1,6})(?=$|[\s`'"),:;])/gim

/**
 * The deterministic stand-in when no model answers: the checkpoint summary,
 * the user's asks and the files the chat mentioned.
 */
export function plainDistill(
  messages: readonly DistillMessage[],
  checkpointSummary?: string
): string {
  const sections: string[] = []
  const summaries = checkpointSummary
    ? [checkpointSummary]
    : messages.map(compactionSummaryOf).filter((s): s is string => !!s)
  if (summaries.length) sections.push(`## Context\n\n${summaries.join('\n\n')}`)
  const asks = messages
    .filter((m) => m.role === 'user' && m.content.trim())
    .map((m) => `- ${m.content.trim().split('\n')[0].slice(0, 200)}`)
    .slice(-20)
  if (asks.length) sections.push(`## What was asked\n\n${asks.join('\n')}`)
  const files = new Set<string>()
  for (const m of messages) {
    if (m.role === 'system') continue
    for (const hit of m.content.matchAll(PATH_RE)) files.add(hit[1])
  }
  if (files.size) {
    const list = [...files].slice(0, 40).map((f) => `- \`${f}\``)
    sections.push(`## Files mentioned\n\n${list.join('\n')}`)
  }
  return sections.join('\n\n') || '_Nothing in this chat to distill yet._'
}
