// Post-processing of completed agent messages: MCQ, plan, diff and binary-choice parts (WS47-6).
// Extracted from stores/chat.ts.

import type { ChatMessagePart } from '../types'
import { useTerminalStore } from '@renderer/stores/terminal'
import { extractBinaryChoice } from './extractBinaryChoice'

/** Build a plain-text summary from parts for the flat `content` field. */
export function buildFlatContent(parts: ChatMessagePart[]): string {
  return parts
    .map((p) => {
      switch (p.type) {
        case 'text':
          return p.text
        case 'multiple-choice':
          return p.choices.map((c) => `${c.key}) ${c.text}`).join(' / ')
        case 'binary-choice':
          return ''
        case 'plan':
          return p.content
        case 'diff-card': {
          if (p.baseMissing) return '[Changes unavailable: starting commit no longer in repo]'
          const total =
            p.files.reduce((s, f) => s + f.additions + f.deletions, 0) +
            (p.omitted ? p.omitted.additions + p.omitted.deletions : 0)
          const n = p.files.length + (p.omitted?.files ?? 0)
          return `[${n} file${n === 1 ? '' : 's'} changed, ${total} modifications]`
        }
        case 'artifact':
          return `[Artifact: ${p.title} (${p.artifactType}, v${p.version})]`
        case 'error':
          return p.text
        case 'image':
        case 'kanban-card':
        case 'context-card':
        case 'thinking':
        case 'tool-use':
        case 'tool-result':
        case 'squad-job-line':
        case 'squad-route':
        case 'squad-reaction':
        case 'squad-ask-answer':
        case 'verify-stuck':
        case 'cut-off':
        case 'compaction-divider':
        case 'handoff-link':
        case 'handoff-divider':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

export async function injectDiffCard(
  terminalId: string,
  msg: import('../types').ChatMessage,
  allMessages: import('../types').ChatMessage[],
  streamCwd?: string
): Promise<void> {
  const terminalStore = useTerminalStore()
  const tab = terminalStore.allTabs.find((t) => t.id === terminalId)

  // Resolve the baseline + cwd from two possible sources:
  //  - One-shot (PTY) sessions carry both on the TerminalTab.
  //  - Stream sessions (persistent Claude + every HTTP-agentic brand) have no
  //    tab, so recover the cwd from the caller and the baseline from the user
  //    message that triggered this turn (captured at submit time in onSubmit).
  // Without this fallback the diff card was silently dead for every stream
  // session, because `allTabs.find(stream:<convId>)` never matched a tab.
  let baselineSha: string | undefined
  let untrackedBaseline: string[] | undefined
  let cwd: string | undefined

  if (tab) {
    // Prefer the per-message baseline (set at user submit time) over the
    // tab-level baseline so sequential one-shot turns each show only their
    // own changes.
    const userMsg = tab.userMsgId ? allMessages.find((m) => m.id === tab.userMsgId) : undefined
    baselineSha = userMsg?.baselineSha ?? tab.baselineSha
    untrackedBaseline = userMsg?.untrackedBaseline ?? tab.untrackedBaseline
    cwd = tab.cwd
  } else {
    const idx = allMessages.indexOf(msg)
    const triggering = (idx >= 0 ? allMessages.slice(0, idx) : allMessages)
      .filter((m) => m.role === 'user')
      .at(-1)
    baselineSha = triggering?.baselineSha
    untrackedBaseline = triggering?.untrackedBaseline
    cwd = streamCwd
  }

  if (!baselineSha || !cwd) return

  try {
    // Files already dirty before the agent ran are excluded in main, before the
    // card's size caps apply, so only changes the agent made are shown.
    // `untrackedBaseline` comes off a reactive message, and IPC's structured
    // clone rejects Proxies ("An object could not be cloned"): send a plain copy.
    const result = await window.api.gitDiffPatch(
      baselineSha,
      cwd,
      untrackedBaseline ? [...untrackedBaseline] : undefined
    )
    if (result.baseMissing) {
      if (!msg.parts) msg.parts = []
      // The baseline commit is gone (deleted worktree, rewritten history), so
      // there's no diff to show. Push an empty card that explains why rather
      // than dropping it without a word.
      msg.parts.push({ type: 'diff-card', baselineSha, cwd, files: [], baseMissing: true })
      msg.content = buildFlatContent(msg.parts)
      return
    }
    const { files, omitted } = result
    if (files.length === 0 && !omitted) return

    if (!msg.parts) msg.parts = []
    msg.parts.push({
      type: 'diff-card',
      baselineSha,
      cwd,
      files,
      ...(omitted ? { omitted } : {})
    })
    msg.content = buildFlatContent(msg.parts)
  } catch (err) {
    console.warn('[diff-card] failed to capture diff:', err)
  }
}

/**
 * If a completed message contains an `ExitPlanMode` tool-use part, collapses it
 * into a single `plan` card.
 *
 * Claude Code plan mode is the source of truth here: when the agent finishes
 * planning it calls `ExitPlanMode`, whose `plan` argument is the full planning
 * markdown and whose `planFilePath` argument points at the plan file the agent
 * wrote under `~/.claude/plans/`. We read the plan from `toolInput.plan` and
 * keep `planFilePath` so "Open in Markdown" / `enhancePlanContent` can load the
 * on-disk document.
 *
 * Crucially this keys on `ExitPlanMode` ALONE — it does NOT require a matching
 * `EnterPlanMode`. Plan mode spans multiple turns (enter + research in one turn,
 * `ExitPlanMode` in a later turn), and each turn is a separate message, so the
 * boundaries never co-occur in one message. The old Enter→Exit pairing could
 * therefore never match, which is why the card fell back to stitching the
 * agent's reasoning text — the "thought spam" that wasn't a real plan.
 */
export function injectPlanPart(
  msg: import('../types').ChatMessage,
  handledLive = false,
  decision?: 'approved' | 'rejected'
): void {
  if (!msg.parts) return
  if (msg.parts.some((p) => p.type === 'plan')) return

  const exitIdx = msg.parts.findIndex((p) => p.type === 'tool-use' && p.toolName === 'ExitPlanMode')
  if (exitIdx === -1) return

  const exitPart = msg.parts[exitIdx]
  // An ExitPlanMode call that errored (e.g. "a blocking interaction is already
  // awaiting the user") never reached the user. Leave the raw tool call and its
  // error as the record rather than offering an approval for a dead request.
  const exitCallId = exitPart.type === 'tool-use' ? exitPart.callId : undefined
  if (
    exitCallId &&
    msg.parts.some((p) => p.type === 'tool-result' && p.callId === exitCallId && p.isError)
  ) {
    return
  }
  const toolInput = exitPart.type === 'tool-use' ? exitPart.toolInput : undefined
  const planFromTool = typeof toolInput?.plan === 'string' ? (toolInput.plan as string).trim() : ''
  const planFilePath =
    typeof toolInput?.planFilePath === 'string' ? (toolInput.planFilePath as string) : undefined

  // The ExitPlanMode tool part (plus an EnterPlanMode part if one happens to share
  // this message, and the Write that produced the plan file) collapse together —
  // collect their indices for removal.
  const removed = new Set<number>([exitIdx])
  msg.parts.forEach((p, i) => {
    if (p.type !== 'tool-use') return
    if (p.toolName === 'EnterPlanMode') removed.add(i)
    if (planFilePath && p.toolName === 'Write' && p.filePath === planFilePath) removed.add(i)
  })

  // When plan mode is engaged, ExitPlanMode arrives as a `can_use_tool` request and
  // the live permission card above the composer is the approval surface. Once the
  // user decides, collapse the raw plan tool parts into a single LOCKED plan card
  // recording that decision: it stays visible as a transcript record but is
  // non-interactive (status != 'pending' hides the Approve/Reject buttons), so it
  // can never be re-approved when this bubble is frozen mid-turn. Without a
  // decision (pending live card still owns approval) append no card and just strip
  // the raw parts. (Preamble/other text in the message is preserved either way.)
  if (handledLive) {
    const kept = msg.parts.filter((_, i) => !removed.has(i))
    if (decision && (planFromTool || planFilePath)) {
      kept.push({
        type: 'plan',
        content: planFromTool,
        filePath: planFilePath,
        status: decision
      })
    }
    msg.parts = kept
    msg.content = buildFlatContent(msg.parts)
    return
  }

  // Legacy fallback (plan mode never engaged, so no can_use_tool fired): there is
  // no live card, so render an approvable plan card inline. Without an authoritative
  // plan (tool input) or a file to read it from there is nothing real to show.
  if (!planFromTool && !planFilePath) return

  const planPart: ChatMessagePart = {
    type: 'plan',
    content: planFromTool,
    // The on-disk plan file is the same document; keep it so the card can open
    // it in Markdown and enhancePlanContent can backfill if `plan` was empty.
    filePath: planFilePath,
    status: 'pending'
  }

  // Append the plan card at the end so preamble/post-plan text renders above it.
  msg.parts = [...msg.parts.filter((_, i) => !removed.has(i)), planPart]
  msg.content = buildFlatContent(msg.parts)
}

/**
 * If the plan part has a filePath (written by the agent during plan mode),
 * read the file and replace the plan card's content with the actual document.
 */
export async function enhancePlanContent(msg: import('../types').ChatMessage): Promise<void> {
  const planPart = msg.parts?.find(
    (p): p is Extract<ChatMessagePart, { type: 'plan' }> => p.type === 'plan'
  )
  if (!planPart?.filePath) return

  try {
    const fileContent = await window.api.fsReadFile(planPart.filePath)
    if (fileContent && fileContent.length > planPart.content.length) {
      planPart.content = fileContent
      msg.content = buildFlatContent(msg.parts!)
    }
  } catch {
    // File may not exist yet or was deleted — keep the summary text
  }
}

/**
 * Returns true if the preamble looks like an agent prompting for a choice —
 * i.e. its last non-blank line ends with `?` or `:`. An empty preamble fails.
 *
 * This is the primary signal that distinguishes a real MCQ from an ordinary
 * lettered/numbered list (status updates, plans, summaries, step lists).
 */
export function preambleLooksLikePrompt(preamble: string): boolean {
  const trimmed = preamble.trim()
  if (!trimmed) return false
  // Real MCQ prompts are short and focused. Long preambles are model reasoning
  // dumps where a self-directed question (ending with ? or :) triggers a false
  // positive. 800 chars / 15 non-blank lines is generous for legitimate prompts.
  const nonBlankLines = trimmed.split('\n').filter((l) => l.trim())
  if (trimmed.length > 800 || nonBlankLines.length > 15) return false
  const lastLine = nonBlankLines[nonBlankLines.length - 1] ?? ''
  return /[?:]\s*$/.test(lastLine.trim())
}

/**
 * Detects a multiple-choice list at the *end* of the text.
 *
 * Strategy: find every line that starts with an MCQ prefix (A) / A. / 1) / 1.)
 * and check whether they form a sequential key series (A→B→C or 1→2→3).
 * Each item's text runs from its prefix to the line before the next item (or end).
 *
 * Guardrails to avoid matching ordinary lists:
 *  - The preamble must end with `?` or `:` (`preambleLooksLikePrompt`).
 *  - There must be no significant content after the last item.
 *  - Numeric lists (1./2./3.) are held to a stricter bar (≤4 short, single-line
 *    items) since they're far more often used as ordinary ordered lists.
 */
export type MCQResult = {
  preamble: string
  choices: Array<{ key: string; text: string }>
  trailing?: string
}

export function extractMCQ(text: string): MCQResult | null {
  const lines = text.trimEnd().split('\n')

  // Find all line indices that start an MCQ item
  const ITEM_START = /^([A-Z]|\d+)[.)]\s+\S/
  const itemLineIndices: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (ITEM_START.test(lines[i].trimStart())) {
      itemLineIndices.push(i)
    }
  }

  // Fallback: single-line inline format like "A) foo / B) bar / C) baz"
  if (itemLineIndices.length < 2) {
    return extractInlineMCQ(lines)
  }

  if (itemLineIndices.length > 6) return null

  // Extract the key from each item's first line
  const keyRe = /^([A-Z]|\d+)[.)]\s+/
  const keys = itemLineIndices.map((li) => {
    const m = lines[li].trimStart().match(keyRe)
    return m ? m[1] : ''
  })

  // Verify keys form a sequential series
  const allLetters = keys.every((k) => /^[A-Z]$/.test(k))
  const allNumbers = keys.every((k) => /^\d+$/.test(k))
  if (!allLetters && !allNumbers) return null

  if (allLetters) {
    const base = keys[0].charCodeAt(0)
    if (!keys.every((k, i) => k.charCodeAt(0) === base + i)) return null
  } else {
    const base = parseInt(keys[0])
    if (!keys.every((k, i) => parseInt(k) === base + i)) return null
  }

  // After the last item there may be a short instruction line ("Reply with the
  // letter…"). We allow a small trailing block and preserve it as a separate
  // text part, but reject anything substantial — that's a strong signal this
  // is a regular list, not a prompt. The previous data-loss bug (silently
  // dropping trailing content) is also fixed by surfacing it via `trailing`.
  const lastItemStart = itemLineIndices[itemLineIndices.length - 1]
  let trailingStart = -1
  for (let i = lastItemStart + 1; i < lines.length; i++) {
    if (!lines[i].trim()) {
      // First blank line after the last item ends the item's continuation block.
      // Anything non-blank past this point is trailing content.
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim()) {
          trailingStart = j
          break
        }
      }
      break
    }
  }

  let trailing: string | undefined
  if (trailingStart !== -1) {
    const trailingLines = lines.slice(trailingStart).filter((l) => l.trim())
    const trailingText = lines.slice(trailingStart).join('\n').trim()
    // Trailing must be short and prose-like — no nested lists, no paragraphs.
    if (trailingLines.length > 3) return null
    if (trailingText.length > 300) return null
    if (/^([A-Z]|\d+)[.)]\s+\S/m.test(trailingText)) return null
    trailing = trailingText
  }

  // Extract each item's full text (first line prefix stripped + any continuation lines)
  const choices = itemLineIndices.map((startLine, i) => {
    const endLine = i < itemLineIndices.length - 1 ? itemLineIndices[i + 1] : lines.length
    const firstLine = lines[startLine].trimStart().replace(keyRe, '').trim()
    const continuationLines = lines
      .slice(startLine + 1, endLine)
      .map((l) => l.trim())
      .filter(Boolean)
    const text = [firstLine, ...continuationLines].join(' ').trim()
    return { key: keys[i], text }
  })

  // Stricter rules for numeric lists — they're overwhelmingly used as ordered
  // lists, so we only accept them when they look unmistakably like a choice prompt.
  if (allNumbers) {
    if (choices.length > 4) return null
    if (choices.some((c) => c.text.length > 120)) return null
  }

  const preamble = lines.slice(0, itemLineIndices[0]).join('\n').trim()
  if (!preambleLooksLikePrompt(preamble)) return null

  return { preamble, choices, trailing }
}

/**
 * Detects an inline MCQ list on a single line, e.g.
 *   "A) foo / B) bar / C) baz"
 * The choices may appear on the last line; any preceding lines are preamble.
 */
export function extractInlineMCQ(lines: string[]): MCQResult | null {
  // Walk lines bottom-up to find the first non-empty line — that's the candidate
  let candidateIdx = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim()) {
      candidateIdx = i
      break
    }
  }
  if (candidateIdx === -1) return null

  const candidate = lines[candidateIdx].trim()

  // Match all "<key>) text" segments. A segment's text runs until the next
  // segment's key prefix (or end of string).  Allow A-Z and digit keys.
  const SEGMENT = /(^|\s\/?\s*)([A-Z]|\d+)[.)]\s+/g
  type Match = { key: string; start: number; textStart: number }
  const matches: Match[] = []
  let m: RegExpExecArray | null
  while ((m = SEGMENT.exec(candidate)) !== null) {
    matches.push({ key: m[2], start: m.index, textStart: m.index + m[0].length })
  }

  if (matches.length < 2 || matches.length > 6) return null

  // Verify keys form a sequential series
  const keys = matches.map((x) => x.key)
  const allLetters = keys.every((k) => /^[A-Z]$/.test(k))
  const allNumbers = keys.every((k) => /^\d+$/.test(k))
  if (!allLetters && !allNumbers) return null
  if (allLetters) {
    const base = keys[0].charCodeAt(0)
    if (!keys.every((k, i) => k.charCodeAt(0) === base + i)) return null
  } else {
    const base = parseInt(keys[0])
    if (!keys.every((k, i) => parseInt(k) === base + i)) return null
  }

  const choices = matches.map((match, i) => {
    const end = i < matches.length - 1 ? matches[i + 1].start : candidate.length
    const raw = candidate.slice(match.textStart, end)
    // Strip a trailing " / " separator from the previous match's segment
    return { key: match.key, text: raw.replace(/\s*\/\s*$/, '').trim() }
  })

  // Stricter rules for numeric inline lists — see extractMCQ.
  if (allNumbers) {
    if (choices.length > 4) return null
    if (choices.some((c) => c.text.length > 120)) return null
  }

  const preamble = lines.slice(0, candidateIdx).join('\n').trim()
  if (!preambleLooksLikePrompt(preamble)) return null

  return { preamble, choices }
}

/**
 * If a completed message ends with an MCQ, splits the message's text content
 * into preamble + multiple-choice (+ optional trailing instructions).
 *
 * Joins the text from ALL text parts (in order) before extracting, so an MCQ
 * whose items got split across multiple parts by interleaved thinking/tool
 * events is still detected. Non-text parts (thinking, tool-use, tool-result)
 * are preserved at the front of the new parts list.
 */
export function injectMCQPart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return

  // If the model produced substantial thinking, any numbered lists in the text
  // output are almost certainly reasoning artifacts, not user-directed prompts.
  const thinkingLen = msg.parts
    .filter((p) => p.type === 'thinking')
    .reduce((sum, p) => sum + ((p as { text?: string }).text?.length ?? 0), 0)
  if (thinkingLen > 200) return

  const textParts = msg.parts.filter((p) => p.type === 'text') as Array<{
    type: 'text'
    text: string
  }>
  if (textParts.length === 0) return

  // Join with newlines so MCQ items split across parts still line up correctly.
  const joined = textParts.map((p) => p.text).join('\n')

  const mcq = extractMCQ(joined)

  if (!mcq) return

  // Preserve all non-text parts in their original order, then append the
  // structured MCQ at the end.
  const nonTextParts = msg.parts.filter((p) => p.type !== 'text')
  const newParts: ChatMessagePart[] = [...nonTextParts]
  if (mcq.preamble) newParts.push({ type: 'text', text: mcq.preamble })
  newParts.push({ type: 'multiple-choice', choices: mcq.choices })
  if (mcq.trailing) newParts.push({ type: 'text', text: mcq.trailing })
  msg.parts = newParts
  msg.content = buildFlatContent(msg.parts)
}

/**
 * If a completed message ends with a binary yes/no question, appends a
 * binary-choice part. Does NOT replace any existing text — the question
 * stays visible, buttons appear below it.
 *
 * Runs independently of injectMCQPart — no cross-contamination.
 */
export function injectBinaryChoicePart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return
  if (msg.parts.some((p) => p.type === 'multiple-choice')) return

  const textParts = msg.parts.filter((p) => p.type === 'text') as Array<{
    type: 'text'
    text: string
  }>
  if (textParts.length === 0) return

  const joined = textParts.map((p) => p.text).join('\n')
  const result = extractBinaryChoice(joined)
  if (!result) return

  msg.parts.push({ type: 'binary-choice' })
  msg.content = buildFlatContent(msg.parts)
}
