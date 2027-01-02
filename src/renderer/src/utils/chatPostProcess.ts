// Post-processing of completed agent messages: MCQ, plan, diff and binary-choice parts.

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
        case 'squad-job-link':
        case 'verify-stuck':
        case 'cut-off':
        case 'auto-continue':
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

  // Stream sessions have no terminal tab, so the cwd comes from the caller and the baseline from
  // the user message that triggered this turn. Without this fallback the diff card was silently
  // dead for every stream session, since the lookup by stream id never matched.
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
    // Files dirty before the agent ran are excluded in main, before size caps apply.
    // `untrackedBaseline` is a reactive proxy and IPC's structured clone rejects Proxies, so send
    // a plain copy.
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
 * Collapses an `ExitPlanMode` tool-use part into one `plan` card. Keys on ExitPlanMode alone: plan
 * mode spans turns, so an EnterPlanMode pairing never shares a message. The plan text is
 * `toolInput.plan`; `planFilePath` keeps the file.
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

  const removed = new Set<number>([exitIdx])
  msg.parts.forEach((p, i) => {
    if (p.type !== 'tool-use') return
    if (p.toolName === 'EnterPlanMode') removed.add(i)
    if (planFilePath && p.toolName === 'Write' && p.filePath === planFilePath) removed.add(i)
  })

  // Plan mode routes ExitPlanMode through the live can_use_tool card. Once decided, collapse the
  // raw plan parts into one locked plan card (status != 'pending' hides its buttons) so a frozen
  // bubble cannot re-approve. Without a decision, strip the raw parts and add no card.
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

  // Legacy fallback for when plan mode never engaged (no can_use_tool fired), so no live card
  // exists. Render an approvable plan card inline only if there is a real plan (tool input) or a
  // file to read it from.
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
 * Returns true when the last non-blank line ends with `?` or `:`; an empty preamble fails. This is
 * the primary signal separating a real MCQ from an ordinary lettered or numbered list.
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
 * Detects an MCQ list at the end of the text, where prefix lines form a sequential key run (A/B/C
 * or 1/2/3). Guardrails: the preamble must look like a prompt, little may follow the last item,
 * and numeric lists may have at most 4 short items.
 */
export type MCQResult = {
  preamble: string
  choices: Array<{ key: string; text: string }>
  trailing?: string
}

export function extractMCQ(text: string): MCQResult | null {
  const lines = text.trimEnd().split('\n')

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

  const keyRe = /^([A-Z]|\d+)[.)]\s+/
  const keys = itemLineIndices.map((li) => {
    const m = lines[li].trimStart().match(keyRe)
    return m ? m[1] : ''
  })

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

  // After the last item a short instruction line is kept as a separate text part; anything
  // substantial rejects the match, as it signals a regular list. Surfacing it via `trailing` also
  // fixes a past silent-drop data loss bug.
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

  const choices = itemLineIndices.map((startLine, i) => {
    const lastEnd = trailingStart === -1 ? lines.length : trailingStart
    const endLine = i < itemLineIndices.length - 1 ? itemLineIndices[i + 1] : lastEnd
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
    return { key: match.key, text: raw.replace(/\s*\/\s*$/, '').trim() }
  })

  if (allNumbers) {
    if (choices.length > 4) return null
    if (choices.some((c) => c.text.length > 120)) return null
  }

  const preamble = lines.slice(0, candidateIdx).join('\n').trim()
  if (!preambleLooksLikePrompt(preamble)) return null

  return { preamble, choices }
}

/**
 * Splits a completed message ending in an MCQ into preamble, multiple-choice and optional trailing
 * parts. Text is joined across all text parts first, so items split by interleaved thinking or
 * tool events still match.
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

  const nonTextParts = msg.parts.filter((p) => p.type !== 'text')
  const newParts: ChatMessagePart[] = [...nonTextParts]
  if (mcq.preamble) newParts.push({ type: 'text', text: mcq.preamble })
  newParts.push({ type: 'multiple-choice', choices: mcq.choices })
  if (mcq.trailing) newParts.push({ type: 'text', text: mcq.trailing })
  msg.parts = newParts
  msg.content = buildFlatContent(msg.parts)
}

/**
 * Appends a binary-choice part when a completed message ends with a yes/no question. Existing text
 * is kept and the buttons render below it; this runs independently of injectMCQPart.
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
