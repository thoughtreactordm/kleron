import { defineStore } from 'pinia'
import { ref, computed } from 'vue'

import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSettingsStore } from '@renderer/stores/settings'
import type { AgentConfig, ChatMessage, ChatMessagePart } from '../types'

export const useChatStore = defineStore('chat', () => {
  const { agents, defaultAgent } = useAgentConfig()
  const settingsStore = useSettingsStore()

  const savedModelId = settingsStore.get('chat.defaultModel') as string
  const initialAgent =
    agents.value.find((a) => a.id === savedModelId) ?? defaultAgent.value

  const messages = ref<ChatMessage[]>([])
  const selectedAgent = ref<AgentConfig | null>(initialAgent)

  /**
   * Per-thread CLI session state. A chat thread binds to a single worktree the
   * first time an agent runs in it, so subsequent turns share the same filesystem
   * (the agent can `ls`, run tests, and edit files the prior turn produced).
   * `claudeSessionId` is captured from the CLI's stream-json `system/init` event
   * and replayed via `--resume` on the next turn so the agent itself stays
   * conversationally stateful — provided the agent's id hasn't changed.
   */
  interface ChatSession {
    worktreeId?: string
    worktreePath?: string
    /** Agent id at session creation. Resume only applies when the agent matches. */
    agentId?: string
    /** Most recent CLI session id seen via stream-json init. */
    claudeSessionId?: string
  }
  const chatSession = ref<ChatSession>({})

  /** Terminal tab ID of the currently streaming agent response. */
  const activeTerminalId = ref<string | null>(null)

  /** Whether an agent response is currently streaming. */
  const isStreaming = computed(() => activeTerminalId.value !== null)

  function addMessage(message: ChatMessage): void {
    messages.value.push(message)
  }

  /**
   * Create a new agent message linked to a terminal tab and mark it as streaming.
   * Returns the message ID.
   */
  function startAgentMessage(terminalId: string, agentLabel: string): string {
    const id = crypto.randomUUID()
    const message: ChatMessage = {
      id,
      role: 'agent',
      content: '',
      timestamp: new Date().toISOString(),
      terminalId,
      agentLabel,
      parts: [],
      streaming: true
    }
    messages.value.push(message)
    activeTerminalId.value = terminalId
    return id
  }

  /** Append a part to the agent message linked to the given terminal. */
  function appendPart(terminalId: string, part: ChatMessagePart): void {
    const msg = messages.value.find((m) => m.terminalId === terminalId && m.streaming)
    if (!msg) return

    if (!msg.parts) msg.parts = []

    // For text parts, merge consecutive text blocks
    if (part.type === 'text') {
      const last = msg.parts[msg.parts.length - 1]
      if (last?.type === 'text') {
        last.text += part.text
        // Also update flat content for compatibility
        msg.content = buildFlatContent(msg.parts)
        return
      }
    }

    msg.parts.push(part)
    msg.content = buildFlatContent(msg.parts)
  }

  /** Mark the streaming message for the given terminal as complete. */
  function completeAgentMessage(terminalId: string): void {
    const msg = messages.value.find((m) => m.terminalId === terminalId && m.streaming)
    if (msg) {
      msg.streaming = false
      if (!msg.parts?.length) {
        msg.content = 'Agent completed with no text output.'
      } else {
        injectMCQPart(msg)
      }
    }
    if (activeTerminalId.value === terminalId) {
      activeTerminalId.value = null
    }
  }

  function setSelectedAgent(agent: AgentConfig | null): void {
    selectedAgent.value = agent
  }

  /** Bind a worktree to this chat thread (called from useKickoff on the first turn). */
  function bindChatWorktree(worktreeId: string, worktreePath: string, agentId: string): void {
    chatSession.value.worktreeId = worktreeId
    chatSession.value.worktreePath = worktreePath
    chatSession.value.agentId = agentId
  }

  /** Update the most recent CLI session id (from stream-json init). */
  function setClaudeSessionId(sessionId: string): void {
    chatSession.value.claudeSessionId = sessionId
  }

  function clearChat(): void {
    messages.value = []
    activeTerminalId.value = null
    chatSession.value = {}
  }

  return {
    messages,
    selectedAgent,
    activeTerminalId,
    isStreaming,
    chatSession,
    addMessage,
    startAgentMessage,
    appendPart,
    completeAgentMessage,
    setSelectedAgent,
    bindChatWorktree,
    setClaudeSessionId,
    clearChat
  }
})

/** Build a plain-text summary from parts for the flat `content` field. */
function buildFlatContent(parts: ChatMessagePart[]): string {
  return parts
    .map((p) => {
      switch (p.type) {
        case 'text':
          return p.text
        case 'multiple-choice':
          return p.choices.map((c) => `${c.key}) ${c.text}`).join(' / ')
        case 'thinking':
        case 'tool-use':
        case 'tool-result':
          return ''
      }
    })
    .filter(Boolean)
    .join('\n\n')
}

/**
 * Detects a multiple-choice list anywhere in the text.
 *
 * Strategy: find every line that starts with an MCQ prefix (A) / A. / 1) / 1.)
 * and check whether they form a sequential key series (A→B→C or 1→2→3).
 * Each item's text runs from its prefix to the line before the next item (or end).
 * This handles blank-line-separated paragraphs, consecutive lines, and anything in between.
 */
function extractMCQ(
  text: string
): { preamble: string; choices: Array<{ key: string; text: string }> } | null {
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

  const preamble = lines.slice(0, itemLineIndices[0]).join('\n').trim()
  return { preamble, choices }
}

/**
 * Detects an inline MCQ list on a single line, e.g.
 *   "A) foo / B) bar / C) baz"
 * The choices may appear on the last line; any preceding lines are preamble.
 */
function extractInlineMCQ(
  lines: string[]
): { preamble: string; choices: Array<{ key: string; text: string }> } | null {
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

  const preambleLines = lines.slice(0, candidateIdx)
  return { preamble: preambleLines.join('\n').trim(), choices }
}

/**
 * If the last text part of a completed message contains a trailing MCQ list,
 * splits it into a text part (preamble) and a multiple-choice part.
 */
function injectMCQPart(msg: import('../types').ChatMessage): void {
  if (!msg.parts) return

  const lastTextIdx = msg.parts.reduce<number>((found, p, i) => (p.type === 'text' ? i : found), -1)
  if (lastTextIdx === -1) return

  const lastText = msg.parts[lastTextIdx] as { type: 'text'; text: string }
  const mcq = extractMCQ(lastText.text)
  if (!mcq) return

  const newParts: ChatMessagePart[] = msg.parts.slice(0, lastTextIdx)
  if (mcq.preamble) newParts.push({ type: 'text', text: mcq.preamble })
  newParts.push({ type: 'multiple-choice', choices: mcq.choices })
  msg.parts = newParts
  msg.content = buildFlatContent(msg.parts)
}
