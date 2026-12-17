import {
  computed,
  onMounted,
  onUnmounted,
  shallowRef,
  toRaw,
  watch,
  type ComputedRef,
  type Ref
} from 'vue'
import type { ChatMessage } from '@renderer/types/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  CHAT_ROLODEX_KINDS,
  type ChatRolodexKind,
  type ChatRolodexSize,
  type ChatVerbosityMode
} from '@shared/settings/schema'
import { buildSegments, roundSummary, type Segment } from './useMessageSegments'

/**
 * Chat Rolodex: the quick-jump strip on a chat's right edge. Each notable item
 * in the loaded thread (your messages, agent replies, tool rounds, errors,
 * plans, questions, changes, artifacts, images) becomes a mark that the strip
 * draws as a dot and can scroll back to.
 *
 * Marks anchor to a message (`data-message-id`) and, for in-reply content, to
 * the segment index `MessageParts` stamps as `data-chat-seg`. They come from
 * the same `buildSegments` the transcript renders with, so the indices match.
 */

export type RolodexDotSize = Exclude<ChatRolodexSize, 'off'>

export interface RolodexMark {
  /** Stable per thread: `<messageId>:<seg | msg>`. */
  key: string
  messageId: string
  /** Index of the message in the loaded thread. */
  messageIndex: number
  /** Segment inside the message to land on; absent = the message itself. */
  seg?: number
  kind: ChatRolodexKind
  label: string
  size: RolodexDotSize
}

type RawMark = Omit<RolodexMark, 'messageIndex' | 'size'>

export const ROLODEX_KIND_LABEL: Record<ChatRolodexKind, string> = {
  user: 'You',
  reply: 'Reply',
  tools: 'Tools',
  error: 'Error',
  plan: 'Plan',
  question: 'Question',
  diff: 'Changes',
  artifact: 'Artifact',
  image: 'Image'
}

/** Dot colour per kind, shared by the strip and its settings. */
export const ROLODEX_KIND_CLASS: Record<ChatRolodexKind, string> = {
  user: 'bg-primary',
  reply: 'bg-(--ui-text-muted)',
  tools: 'bg-(--ui-text-dimmed)',
  error: 'bg-error',
  plan: 'bg-info',
  question: 'bg-warning',
  diff: 'bg-success',
  artifact: 'bg-secondary',
  image: 'bg-secondary'
}

/** Highlight tone per kind, matching the dot (grey dots highlight in primary). */
export const ROLODEX_KIND_TONE: Record<ChatRolodexKind, string> = {
  user: 'var(--ui-primary)',
  reply: 'var(--ui-primary)',
  tools: 'var(--ui-primary)',
  error: 'var(--ui-error)',
  plan: 'var(--ui-info)',
  question: 'var(--ui-warning)',
  diff: 'var(--ui-success)',
  artifact: 'var(--ui-secondary)',
  image: 'var(--ui-secondary)'
}

const LABEL_MAX = 80
/** Scrolling this far from a landed jump lets go of its "current" dot. */
const LEAVE_PX = 24

/** First meaningful line of markdown-ish text, stripped of its syntax and clipped. */
export function rolodexLabel(text: string | undefined): string {
  if (!text) return ''
  for (const raw of text.split('\n')) {
    const line = raw
      .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+|```\S*)/, '')
      .replace(/[*_`~]+/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .trim()
    if (line) return line.length > LABEL_MAX ? `${line.slice(0, LABEL_MAX - 1)}…` : line
  }
  return ''
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function roundFailure(seg: Extract<Segment, { kind: 'round' }>): string | null {
  for (let i = 0; i < seg.parts.length; i++) {
    const p = seg.parts[i]
    if (p.type !== 'tool-result' || !p.isError) continue
    const use = seg.parts
      .slice(0, i)
      .reverse()
      .find((q) => q.type === 'tool-use' && (!p.callId || q.callId === p.callId))
    return use?.type === 'tool-use' ? `${use.toolName} failed` : 'Tool call failed'
  }
  return null
}

/**
 * Every mark one message could carry, before the size settings filter them.
 * `quiet` mirrors the transcript: rounds aren't rendered, so a failed round
 * anchors to its message and plain tool rounds aren't marked.
 */
export function rolodexMarksForMessage(
  msg: ChatMessage,
  opts: { showThinking: boolean; quiet: boolean }
): RawMark[] {
  if (msg.role === 'user') {
    const label =
      rolodexLabel(msg.displayContent ?? msg.content) ||
      (msg.parts?.some((p) => p.type === 'image') ? 'Image' : 'Your message')
    return [{ key: `${msg.id}:msg`, messageId: msg.id, kind: 'user', label }]
  }
  if (msg.role !== 'agent') return []

  const segments = buildSegments(msg.parts, opts.showThinking)
  const firstText = segments.find((s) => s.kind === 'text')
  const replyLabel = msg.streaming
    ? 'Replying…'
    : rolodexLabel(firstText?.kind === 'text' ? firstText.part.text : msg.content) || 'Agent reply'
  const out: RawMark[] = [
    { key: `${msg.id}:msg`, messageId: msg.id, kind: 'reply', label: replyLabel }
  ]

  const push = (seg: number | undefined, kind: ChatRolodexKind, label: string): void => {
    out.push({
      key: `${msg.id}:${seg ?? `msg-${out.length}`}`,
      messageId: msg.id,
      seg,
      kind,
      label
    })
  }

  segments.forEach((s, i) => {
    switch (s.kind) {
      case 'round': {
        const failed = roundFailure(s)
        if (failed) push(opts.quiet ? undefined : i, 'error', failed)
        else if (!opts.quiet) push(i, 'tools', roundSummary(s.parts) || 'Tool calls')
        break
      }
      case 'diff-slice':
        push(i, 'tools', `Edited ${basename(s.files[0].filePath)}`)
        break
      case 'error':
        push(i, 'error', rolodexLabel(s.part.text) || 'Error')
        break
      case 'plan':
        push(i, 'plan', rolodexLabel(s.part.content) || 'Plan')
        break
      case 'choice':
        push(i, 'question', `${s.part.choices.length} options`)
        break
      case 'binary-choice':
        push(i, 'question', 'Yes or no')
        break
      case 'diff': {
        const n = s.part.files.length + (s.part.omitted?.files ?? 0)
        push(i, 'diff', `${n} file${n === 1 ? '' : 's'} changed`)
        break
      }
      case 'artifact':
        push(i, 'artifact', s.part.title || 'Artifact')
        break
      case 'image':
        push(i, 'image', s.part.caption || s.part.filename || 'Screenshot')
        break
    }
  })
  return out
}

/**
 * Finished messages are frozen (WS20-10), so their marks are cached by
 * identity. The parts count and verbosity join the key because a turn's
 * closing diff card can land after `streaming` clears, and verbosity changes
 * which segments render.
 */
const markCache = new WeakMap<object, { sig: string; marks: RawMark[] }>()

function cachedMarks(msg: ChatMessage, verbosity: ChatVerbosityMode): RawMark[] {
  const opts = { showThinking: verbosity === 'verbose', quiet: verbosity === 'quiet' }
  if (msg.streaming) return rolodexMarksForMessage(msg, opts)
  const raw = toRaw(msg)
  const sig = `${verbosity}#${msg.parts?.length ?? 0}`
  const hit = markCache.get(raw)
  if (hit && hit.sig === sig) return hit.marks
  const marks = rolodexMarksForMessage(msg, opts)
  markCache.set(raw, { sig, marks })
  return marks
}

/** Inclusive range of loaded-message indices on screen. */
export interface RolodexViewRange {
  first: number
  last: number
}

export interface ChatRolodex {
  enabled: ComputedRef<boolean>
  marks: ComputedRef<RolodexMark[]>
  /** Messages currently on screen, for the strip's "you are here" emphasis. */
  inView: Ref<RolodexViewRange | null>
  /** The mark one step from the reader's place, or null at either end. */
  neighbour: (dir: 1 | -1) => RolodexMark | null
  /** The mark last jumped to, until the reader scrolls away from it. */
  currentKey: ComputedRef<string | null>
  /** Note a jump as it starts, so a quick next step continues from it. */
  noteJump: (mark: RolodexMark) => void
  /** Note where the jump landed; scrolling away from there clears it. */
  noteLanded: (mark: RolodexMark) => void
}

export function useChatRolodex(opts: {
  messages: Ref<ChatMessage[]>
  container: Ref<HTMLElement | null>
}): ChatRolodex {
  const settingsStore = useSettingsStore()

  const enabled = computed(() => settingsStore.get('chat.rolodex.enabled') !== false)

  const sizes = computed(() => {
    const out = {} as Record<ChatRolodexKind, ChatRolodexSize>
    for (const kind of CHAT_ROLODEX_KINDS) {
      out[kind] = (settingsStore.get(`chat.rolodex.marks.${kind}`) as ChatRolodexSize) ?? 'off'
    }
    return out
  })

  const marks = computed<RolodexMark[]>(() => {
    if (!enabled.value) return []
    const verbosity = (settingsStore.get('chat.verbosityMode') as ChatVerbosityMode) ?? 'default'
    const out: RolodexMark[] = []
    opts.messages.value.forEach((msg, messageIndex) => {
      for (const m of cachedMarks(msg, verbosity)) {
        const size = sizes.value[m.kind]
        if (size !== 'off') out.push({ ...m, messageIndex, size })
      }
    })
    return out
  })

  // ── What's on screen ────────────────────────────────────────────────────
  // Two hit tests (top and bottom edge) per frame instead of observing every
  // row: rows mount lazily and the window pages, so a fixed observer set would
  // keep going stale.
  const inView = shallowRef<RolodexViewRange | null>(null)
  let frame: number | null = null

  /** The last jump; `scrollTop` is NaN until it lands. */
  const current = shallowRef<{ key: string; scrollTop: number } | null>(null)
  const currentKey = computed(() => current.value?.key ?? null)

  function messageIdNear(x: number, y: number, step: number, limit: number): string | null {
    for (let i = 0; i < 6; i++) {
      const probe = y + i * step
      if (step > 0 ? probe > limit : probe < limit) break
      const el = document.elementFromPoint(x, probe)
      const id = el?.closest<HTMLElement>('[data-message-id]')?.dataset.messageId
      if (id) return id
    }
    return null
  }

  function measure(): void {
    frame = null
    const el = opts.container.value
    if (!el || !enabled.value) return
    const rect = el.getBoundingClientRect()
    if (rect.height === 0) return
    const x = rect.left + rect.width / 2
    const topId = messageIdNear(x, rect.top + 8, 24, rect.bottom)
    const bottomId = messageIdNear(x, rect.bottom - 8, -24, rect.top)
    const msgs = opts.messages.value
    const first = topId ? msgs.findIndex((m) => m.id === topId) : -1
    const last = bottomId ? msgs.findIndex((m) => m.id === bottomId) : -1
    if (first < 0 && last < 0) {
      inView.value = null
      return
    }
    const next = { first: first < 0 ? last : first, last: last < 0 ? first : last }
    if (next.first !== inView.value?.first || next.last !== inView.value?.last) inView.value = next
    const jump = current.value
    if (
      jump &&
      !Number.isNaN(jump.scrollTop) &&
      Math.abs(el.scrollTop - jump.scrollTop) > LEAVE_PX
    ) {
      current.value = null
    }
  }

  function scheduleMeasure(): void {
    if (frame === null) frame = requestAnimationFrame(measure)
  }

  let observed: HTMLElement | null = null
  let resizeObserver: ResizeObserver | null = null
  function bind(el: HTMLElement | null): void {
    observed?.removeEventListener('scroll', scheduleMeasure)
    resizeObserver?.disconnect()
    observed = el
    if (!el) return
    el.addEventListener('scroll', scheduleMeasure, { passive: true })
    resizeObserver = new ResizeObserver(scheduleMeasure)
    resizeObserver.observe(el)
    scheduleMeasure()
  }

  onMounted(() => bind(opts.container.value))
  watch(opts.container, (el) => bind(el))
  watch([marks, enabled], scheduleMeasure)
  onUnmounted(() => {
    bind(null)
    if (frame !== null) cancelAnimationFrame(frame)
  })

  // ── Stepping (Alt+↑ / Alt+↓ and the palette) ────────────────────────────
  function noteJump(mark: RolodexMark): void {
    current.value = { key: mark.key, scrollTop: Number.NaN }
  }

  function noteLanded(mark: RolodexMark): void {
    if (current.value?.key !== mark.key) return
    current.value = { key: mark.key, scrollTop: opts.container.value?.scrollTop ?? 0 }
  }

  function neighbour(dir: 1 | -1): RolodexMark | null {
    const list = marks.value
    if (list.length === 0) return null
    // Continue from the last jump while the reader hasn't scrolled away from it.
    const jump = current.value
    if (jump) {
      const at = list.findIndex((m) => m.key === jump.key)
      if (at >= 0) return list[at + dir] ?? null
    }
    const range = inView.value
    if (!range) return dir === 1 ? list[0] : list[list.length - 1]
    if (dir === 1) return list.find((m) => m.messageIndex > range.first) ?? null
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].messageIndex < range.first) return list[i]
    }
    return null
  }

  return { enabled, marks, inView, currentKey, neighbour, noteJump, noteLanded }
}
