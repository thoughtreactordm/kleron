import { computed, toRaw, type ComputedRef, type Ref } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import {
  splitStreamingMarkdown,
  type PendingBlockPlaceholder
} from '@renderer/utils/streamingMarkdown'
import { grammarEpoch, themeEpoch } from '@renderer/utils/shiki'
import { buildEditSliceDiff, type EditSliceFile } from '@shared/editSliceDiff'
import { kleronOp } from '@renderer/utils/toolPartUi'
import {
  extractBackgroundTaskId,
  isBackgroundPendingResult,
  isPermissionDenialResult
} from '@renderer/utils/toolResultAttribution'
import {
  delegateJobIdFromToolResult,
  isDelegateToolName,
  subagentSpecsFromToolUse
} from './useSubagentSpecs'
import { useSettingsStore } from '@renderer/stores/settings'
import { NO_OUTPUT_PLACEHOLDER } from '@renderer/utils/conversationHistory'
import type { ChatMessage, ChatMessagePart } from '../types'

export type TextPart = Extract<ChatMessagePart, { type: 'text' }>
export type ErrorPart = Extract<ChatMessagePart, { type: 'error' }>
export type ChoicePart = Extract<ChatMessagePart, { type: 'multiple-choice' }>
export type BinaryChoicePart = Extract<ChatMessagePart, { type: 'binary-choice' }>
export type PlanPart = Extract<ChatMessagePart, { type: 'plan' }>
export type DiffPart = Extract<ChatMessagePart, { type: 'diff-card' }>
export type ArtifactPart = Extract<ChatMessagePart, { type: 'artifact' }>
export type ImagePart = Extract<ChatMessagePart, { type: 'image' }>
export type CompactionPart = Extract<ChatMessagePart, { type: 'compaction-divider' }>
export type RoundInnerPart = Extract<
  ChatMessagePart,
  { type: 'thinking' | 'tool-use' | 'tool-result' }
> & { count?: number }

/**
 * Mid-stream per-edit diff derived from an `agent:file-edit` tool-use part.
 * `files` is the one-file list ChatDiffCard takes, cached with the slice so
 * the prop keeps its identity across recomputes.
 */
export type DiffSliceSegment = {
  kind: 'diff-slice'
  files: [EditSliceFile]
  toolName: string
  /** True when the edit tool call was denied at the permission prompt and never applied. */
  rejected?: boolean
  /** Denial text from the tool-result, when rejected. */
  rejectionReason?: string
}

export type Segment =
  | { kind: 'text'; part: TextPart }
  | { kind: 'error'; part: ErrorPart }
  | { kind: 'choice'; part: ChoicePart }
  | { kind: 'binary-choice'; part: BinaryChoicePart }
  | { kind: 'plan'; part: PlanPart }
  | { kind: 'diff'; part: DiffPart }
  | { kind: 'artifact'; part: ArtifactPart }
  | { kind: 'image'; part: ImagePart }
  | { kind: 'compaction'; part: CompactionPart }
  | DiffSliceSegment
  | {
      kind: 'round'
      parts: RoundInnerPart[]
      awaitResults?: ReadonlyMap<string, DelegateAwaitResult>
    }

export interface RenderedTextChunk {
  /** Stable key across flushes so Vue preserves settled DOM nodes. */
  key: string
  /** Rendered HTML for prose / settled blocks; empty while pending. */
  html: string
  /** True when a complex block (table/code/blockquote) just finished assembling and should fade in once. */
  reveal?: boolean
  /** Live placeholder metadata while an incomplete table/code/blockquote is still streaming. */
  pending?: PendingBlockPlaceholder
}

export interface UseMessageSegmentsReturn {
  segments: ComputedRef<Segment[]>
  renderedTextHtml: ComputedRef<Map<TextPart, string>>
  renderedTextChunks: ComputedRef<Map<TextPart, RenderedTextChunk[]>>
  /** Whether any segment is visible in the current verbosity (else the fallback shows). */
  showParts: ComputedRef<boolean>
  fallbackContentHtml: ComputedRef<string>
  isRoundCollapsed: ComputedRef<boolean>
  roundSummary: (parts: RoundInnerPart[]) => string
}

// Both caches key on the raw part, so an entry survives the streaming proxy →
// frozen-object swap at turn end (WS20-10) and component remounts (chat switch,
// panel move). Parts are never mutated in place apart from text/thinking
// appends, which the html entry validates against.

/**
 * Rendered markdown per text part, validated against its text and theme.
 * `exact` is false for a streamed render that could differ from rendering the
 * text whole, which the turn's end then redoes.
 */
const htmlCache = new WeakMap<
  TextPart,
  { text: string; theme: string; html: string; exact: boolean }
>()

/**
 * A streaming part's settled head: the text up to the last closed top-level
 * code fence, and its HTML, rendered once a chunk at a time. Only the tail
 * after it re-renders per flush, so Shiki stops re-highlighting closed fences.
 */
const settledCache = new WeakMap<TextPart, { theme: string; text: string; html: string }>()

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
/** A whole-message ```markdown wrapper, which `renderMarkdown` unwraps. */
const WHOLE_FENCE_OPEN = /^```(?:markdown|md)?\s*\n/i
/** Link reference definitions are the one construct markdown resolves across blocks. */
const REFERENCE_DEF = /^ {0,3}\[[^\]\n]+\]:/m

/**
 * Where the markdown from `from` on stops being able to change: the end of the
 * line closing the last complete code fence opened at column 0. A column-0
 * fence ends any list or paragraph before it, and the renderer has raw HTML
 * off, so the text either side of that line renders the same apart as
 * together. `from` must itself be such a boundary (or 0).
 */
export function settledMarkdownEnd(text: string, from = 0): number {
  let end = from
  let open: { ch: string; len: number; top: boolean } | null = null
  let i = from
  for (let nl = text.indexOf('\n', i); nl !== -1; nl = text.indexOf('\n', i)) {
    const line = text.charCodeAt(nl - 1) === 13 ? text.slice(i, nl - 1) : text.slice(i, nl)
    if (!open) {
      const m = FENCE_OPEN.exec(line)
      // A backtick fence's info string can't hold a backtick: that's inline code.
      if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
        open = { ch: m[2][0], len: m[2].length, top: m[1] === '' }
      }
    } else {
      const m = FENCE_CLOSE.exec(line)
      if (m && m[1][0] === open.ch && m[1].length >= open.len) {
        if (open.top) end = nl + 1
        open = null
      }
    }
    i = nl + 1
  }
  return end
}

/**
 * Per-part chunk cache backing `renderedTextChunks`. Keeps settled blocks
 * (prose, tables, code fences, blockquotes) rendered once and keyed stably so
 * Vue never tears down or re-animates completed blocks while the tail grows.
 */
interface PartChunkState {
  theme: string
  text: string
  streaming: boolean
  wasStreamed: boolean
  heldStarts: Set<number>
  blockHtml: Map<string, { slice: string; html: string }>
  chunks: RenderedTextChunk[]
}

const chunkCache = new WeakMap<TextPart, PartChunkState>()

function renderTextPartChunks(
  key: TextPart,
  text: string,
  theme: string,
  streaming: boolean
): RenderedTextChunk[] {
  const prev = chunkCache.get(key)
  if (prev && prev.theme === theme && prev.text === text && prev.streaming === streaming) {
    return prev.chunks
  }

  // Non-streaming message that never streamed in this session (e.g. hydrated
  // history) renders as one plain chunk with no reveal animation.
  const wasStreamed = streaming || (prev?.wasStreamed ?? false)
  if (!wasStreamed) {
    const html = renderMarkdown(text)
    const chunks: RenderedTextChunk[] = html ? [{ key: 'full', html, reveal: false }] : []
    chunkCache.set(key, {
      theme,
      text,
      streaming: false,
      wasStreamed: false,
      heldStarts: new Set(),
      blockHtml: new Map(),
      chunks
    })
    return chunks
  }

  // Whole-message ```markdown wrapper or cross-block reference links reconcile
  // via full-document rendering once streaming finishes (or live for whole fence).
  if (WHOLE_FENCE_OPEN.test(text.trim()) || (!streaming && REFERENCE_DEF.test(text))) {
    const html = renderMarkdown(text)
    const chunks: RenderedTextChunk[] = html ? [{ key: 'full', html, reveal: false }] : []
    chunkCache.set(key, {
      theme,
      text,
      streaming,
      wasStreamed,
      heldStarts: prev?.heldStarts ?? new Set(),
      blockHtml: new Map(),
      chunks
    })
    return chunks
  }

  const blockHtml =
    prev && prev.theme === theme && text.startsWith(prev.text) ? prev.blockHtml : new Map()
  const heldStarts =
    prev && prev.theme === theme && text.startsWith(prev.text) ? prev.heldStarts : new Set<number>()

  const blocks = splitStreamingMarkdown(text, streaming)
  const chunks: RenderedTextChunk[] = []

  for (const block of blocks) {
    if (!block.closed && block.pending) {
      heldStarts.add(block.start)
      chunks.push({
        key: `pending-${block.kind}-${block.start}`,
        html: '',
        pending: block.pending
      })
      continue
    }

    const slice = text.slice(block.start, block.end)
    const cacheKey = `${block.kind}-${block.start}`
    const cachedBlock = blockHtml.get(cacheKey)
    let html: string
    if (cachedBlock && cachedBlock.slice === slice) {
      html = cachedBlock.html
    } else {
      html = renderMarkdown(slice, { chunk: true })
      blockHtml.set(cacheKey, { slice, html })
    }

    if (!html.trim()) continue
    const reveal = block.kind !== 'prose' && heldStarts.has(block.start)
    chunks.push({
      key: cacheKey,
      html,
      ...(reveal ? { reveal: true } : {})
    })
  }

  chunkCache.set(key, {
    theme,
    text,
    streaming,
    wasStreamed,
    heldStarts,
    blockHtml,
    chunks
  })
  return chunks
}

/**
 * A streaming part's HTML: the cached settled head, plus whatever closed since
 * as one new chunk, plus the open tail.
 */
function renderStreamingText(part: TextPart, text: string, theme: string): string {
  let settled = settledCache.get(part)
  if (!settled || settled.theme !== theme || !text.startsWith(settled.text)) {
    settled = { theme, text: '', html: '' }
    settledCache.set(part, settled)
  }
  const end = settledMarkdownEnd(text, settled.text.length)
  if (end > settled.text.length) {
    settled.html += renderMarkdown(text.slice(settled.text.length, end), { chunk: true })
    settled.text = text.slice(0, end)
  }
  return settled.html + renderMarkdown(text.slice(end), { chunk: true })
}

/**
 * Edit-slice diffs per tool-use part. A Write slice runs an O(n·m) LCS over
 * up to MAX_DIFF_LINES lines, so it must not rerun every time a part arrives.
 */
const sliceCache = new WeakMap<
  ToolUsePart,
  { toolName: string; toolInput: unknown; files: [EditSliceFile] | null }
>()

function cachedSliceFiles(part: ToolUsePart): [EditSliceFile] | null {
  const key = toRaw(part)
  const toolInput = toRaw(part.toolInput)
  const hit = sliceCache.get(key)
  if (hit && hit.toolName === part.toolName && hit.toolInput === toolInput) return hit.files
  const slice = buildEditSliceDiff(part.toolName, part.toolInput)
  const files: [EditSliceFile] | null = slice ? [slice] : null
  sliceCache.set(key, { toolName: part.toolName, toolInput, files })
  return files
}

/**
 * Structural sharing between recomputes: element `i` of `next` is replaced by
 * `share(prev[i], next[i])`, which returns `prev[i]` when the two are
 * equivalent. Returns `prev` itself when every element was kept.
 */
function shareArray<T>(prev: readonly T[], next: T[], share: (a: T, b: T) => T): T[] {
  let changed = prev.length !== next.length
  const out = next.map((item, i) => {
    if (i >= prev.length) return item
    const kept = share(prev[i], item)
    if (kept !== prev[i]) changed = true
    return kept
  })
  return changed ? out : (prev as T[])
}

function shallowEqual(a: object, b: object): boolean {
  const aKeys = Object.keys(a)
  if (aKeys.length !== Object.keys(b).length) return false
  return aKeys.every((k) => a[k as keyof typeof a] === b[k as keyof typeof b])
}

/** Tool-use parts are cloned per build (to carry `count`), so compare those by value. */
function shareRoundPart(prev: RoundInnerPart, next: RoundInnerPart): RoundInnerPart {
  if (prev === next) return prev
  return prev.type === 'tool-use' && next.type === 'tool-use' && shallowEqual(prev, next)
    ? prev
    : next
}

function sameAwaitResultsMap(
  a: ReadonlyMap<string, DelegateAwaitResult> | undefined,
  b: ReadonlyMap<string, DelegateAwaitResult> | undefined
): boolean {
  const aSize = a?.size ?? 0
  const bSize = b?.size ?? 0
  if (aSize !== bSize) return false
  if (aSize === 0 || !a || !b) return true
  for (const [k, v] of a) {
    if (!b.has(k) || !sameAwaitResult(v, b.get(k))) return false
  }
  return true
}

function shareSegment(prev: Segment, next: Segment): Segment {
  if (prev.kind !== next.kind) return next
  if (next.kind === 'round') {
    const prevRound = prev as Extract<Segment, { kind: 'round' }>
    const parts = shareArray(prevRound.parts, next.parts, shareRoundPart)
    const sameMap = sameAwaitResultsMap(prevRound.awaitResults, next.awaitResults)
    if (parts === prevRound.parts && sameMap) return prev
    const awaitResults = sameMap ? prevRound.awaitResults : next.awaitResults
    return awaitResults && awaitResults.size > 0
      ? { kind: 'round', parts, awaitResults }
      : { kind: 'round', parts }
  }
  if (next.kind === 'diff-slice') {
    const prevSlice = prev as DiffSliceSegment
    return prevSlice.files === next.files && prevSlice.toolName === next.toolName ? prev : next
  }
  return (prev as { part: unknown }).part === next.part ? prev : next
}

/**
 * Keep unchanged segments identical across recomputes (WS20 Tier 1.3). Each
 * new part rebuilds the list, but MessageParts' children only re-render when
 * their props change identity, so a long turn's settled rounds, slices and
 * text stay put while only the growing tail updates.
 */
export function shareSegments(prev: Segment[], next: Segment[]): Segment[] {
  return shareArray(prev, next, shareSegment)
}

function sameAwaitResult(
  a: DelegateAwaitResult | undefined,
  b: DelegateAwaitResult | undefined
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.success === b.success &&
    a.result === b.result &&
    a.error === b.error &&
    a.model === b.model &&
    a.durationMs === b.durationMs &&
    a.costUsd === b.costUsd
  )
}

function shareRoundGroup(prev: RoundGroup, next: RoundGroup): RoundGroup {
  if (prev.kind !== next.kind) return next
  if (next.kind === 'tool-card') {
    const p = prev as Extract<RoundGroup, { kind: 'tool-card' }>
    const same =
      p.toolUse === next.toolUse &&
      p.result === next.result &&
      sameAwaitResult(p.awaitResult, next.awaitResult) &&
      shareArray(p.thinking, next.thinking, (a, b) => (a === b ? a : b)) === p.thinking
    return same ? prev : next
  }
  return (prev as { part: unknown }).part === next.part ? prev : next
}

/** Round-group counterpart of `shareSegments`, for RoundCardList's grouping. */
export function shareRoundGroups(prev: RoundGroup[], next: RoundGroup[]): RoundGroup[] {
  return shareArray(prev, next, shareRoundGroup)
}

function findPairedMessageResult(
  parts: ChatMessagePart[],
  useIdx: number,
  callId: string | undefined,
  usedResults: Set<number>
): { result: ToolResultPart; resultIdx: number } | undefined {
  if (callId) {
    for (let j = useIdx + 1; j < parts.length; j++) {
      const cand = parts[j]
      if (cand.type === 'tool-result' && cand.callId === callId && !usedResults.has(j)) {
        usedResults.add(j)
        return { result: cand, resultIdx: j }
      }
    }
    return undefined
  }
  for (let j = useIdx + 1; j < parts.length; j++) {
    const cand = parts[j]
    if (cand.type === 'tool-use') break
    if (cand.type === 'tool-result' && !usedResults.has(j)) {
      usedResults.add(j)
      return { result: cand, resultIdx: j }
    }
  }
  return undefined
}

function collectDelegateAwaits(parts: ChatMessagePart[]): {
  awaitResults: Map<string, DelegateAwaitResult>
  droppedIndices: Set<number>
} {
  const usedResults = new Set<number>()
  const seenJobIds = new Set<string>()
  const awaitResults = new Map<string, DelegateAwaitResult>()
  const droppedIndices = new Set<number>()

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.type !== 'tool-use') continue
    if (
      isDelegateToolName(p.toolName) &&
      subagentSpecsFromToolUse(p.toolName, p.toolInput).length > 0
    ) {
      const paired = findPairedMessageResult(parts, i, p.callId, usedResults)
      const jobId = delegateJobIdFromToolResult(paired?.result.content)
      if (jobId) seenJobIds.add(jobId)
      continue
    }
    if (kleronOp(p.toolName) === 'delegate_await') {
      const jobIds = awaitJobIdsFromInput(p.toolInput)
      const matched = jobIds.filter((id) => seenJobIds.has(id))
      if (matched.length > 0) {
        const paired = findPairedMessageResult(parts, i, p.callId, usedResults)
        droppedIndices.add(i)
        if (paired) {
          droppedIndices.add(paired.resultIdx)
          const parsed = parseDelegateAwaitResult(paired.result.content, paired.result.isError)
          if (parsed) {
            for (const id of matched) awaitResults.set(id, parsed)
          }
        }
      }
    }
  }
  return { awaitResults, droppedIndices }
}

/**
 * Reconcile cross-round `tool-use` + `tool-result` pairs inside a single
 * message. Interim assistant text splits rounds, so a `run_command` tool-use
 * can land in round 1 while its completion `tool-result` arrives in round 2;
 * a background-pending placeholder result can also be superseded by a later
 * terminal result. Returns the attributed result per tool-use index (keyed by
 * that use's part index) and the part indices to drop as redundant.
 */
function reconcileCrossRoundResults(
  parts: ChatMessagePart[],
  droppedIndices: Set<number>
): {
  pairedByUseIndex: Map<number, Extract<ChatMessagePart, { type: 'tool-result' }>>
  skipIndices: Set<number>
} {
  const pairedByUseIndex = new Map<number, Extract<ChatMessagePart, { type: 'tool-result' }>>()
  const skipIndices = new Set<number>()
  const useByCallId = new Map<string, { index: number; roundId: number; summary: string }>()
  const pendingByCallId = new Map<
    string,
    { resultIndex: number; useIndex: number; taskId: string | null }
  >()
  const pendingByTaskId = new Map<
    string,
    { resultIndex: number; useIndex: number; callId?: string }
  >()
  const settledCallIds = new Set<string>()

  let roundId = 0
  for (let i = 0; i < parts.length; i++) {
    if (droppedIndices.has(i)) continue
    const part = parts[i]
    if (
      part.type === 'text' ||
      part.type === 'error' ||
      part.type === 'multiple-choice' ||
      part.type === 'binary-choice' ||
      part.type === 'plan' ||
      part.type === 'diff-card' ||
      part.type === 'artifact' ||
      part.type === 'image'
    ) {
      roundId++
      continue
    }
    if (part.type === 'tool-use' && part.callId) {
      if (!useByCallId.has(part.callId)) {
        useByCallId.set(part.callId, { index: i, roundId, summary: part.summary })
      }
      continue
    }
    if (part.type === 'tool-result') {
      if (isBackgroundPendingResult(part)) {
        const taskId = part.taskId ?? extractBackgroundTaskId(part.content)
        const useInfo = part.callId ? useByCallId.get(part.callId) : undefined
        if (useInfo && part.callId) {
          pendingByCallId.set(part.callId, { resultIndex: i, useIndex: useInfo.index, taskId })
        }
        if (taskId && useInfo) {
          pendingByTaskId.set(taskId, {
            resultIndex: i,
            useIndex: useInfo.index,
            callId: part.callId
          })
        }
        continue
      }
      const useInfo = part.callId ? useByCallId.get(part.callId) : undefined
      const pending = part.callId ? pendingByCallId.get(part.callId) : undefined
      if (pending && part.callId) {
        skipIndices.add(pending.resultIndex)
        skipIndices.add(i)
        pairedByUseIndex.set(pending.useIndex, {
          ...part,
          taskId: part.taskId ?? pending.taskId ?? undefined,
          sourceSummary: part.sourceSummary ?? useByCallId.get(part.callId)?.summary
        })
        settledCallIds.add(part.callId)
      } else if (useInfo && useInfo.roundId < roundId && !settledCallIds.has(part.callId ?? '')) {
        skipIndices.add(i)
        pairedByUseIndex.set(useInfo.index, {
          ...part,
          sourceSummary: part.sourceSummary ?? useInfo.summary
        })
        settledCallIds.add(part.callId ?? '')
      } else if (!part.callId || !useByCallId.has(part.callId)) {
        const taskId = part.taskId ?? extractBackgroundTaskId(part.content)
        const pendingByTask = taskId ? pendingByTaskId.get(taskId) : undefined
        if (taskId && pendingByTask) {
          skipIndices.add(pendingByTask.resultIndex)
          skipIndices.add(i)
          const usePart = parts[pendingByTask.useIndex]
          pairedByUseIndex.set(pendingByTask.useIndex, {
            ...part,
            callId: pendingByTask.callId ?? part.callId,
            taskId,
            sourceSummary:
              part.sourceSummary ?? (usePart?.type === 'tool-use' ? usePart.summary : undefined)
          })
          if (pendingByTask.callId) settledCallIds.add(pendingByTask.callId)
        } else if (part.callId) {
          settledCallIds.add(part.callId)
        }
      } else if (part.callId) {
        settledCallIds.add(part.callId)
      }
      continue
    }
  }

  return { pairedByUseIndex, skipIndices }
}

/**
 * Group the message parts into segments suitable for rendering.
 *
 * - `text` / `multiple-choice` parts pass through as their own segments.
 * - Consecutive `thinking` / `tool-use` / `tool-result` parts collapse into
 *   a single `round` segment. Consecutive identical tool-use calls inside a
 *   round are condensed with a `count` for a cleaner badge display.
 *
 * The round segment is what lets the template hide the full reasoning/tool
 * activity behind a single disclosure once the message stops streaming.
 *
 * `thinking` parts only enter a round when `showThinking` (Verbose density).
 * Otherwise they are skipped here — the stored parts are untouched — so a round
 * of nothing but thinking never forms, and downstream summaries and tool cards
 * never see the hidden thoughts.
 */
export function buildSegments(
  parts: ChatMessagePart[] | undefined,
  showThinking: boolean
): Segment[] {
  if (!parts || parts.length === 0) return []
  const { awaitResults, droppedIndices } = collectDelegateAwaits(parts)
  const { pairedByUseIndex, skipIndices } = reconcileCrossRoundResults(parts, droppedIndices)
  const sharedAwaitResults: ReadonlyMap<string, DelegateAwaitResult> | undefined =
    awaitResults.size > 0 ? awaitResults : undefined
  const out: Segment[] = []
  let currentRound: RoundInnerPart[] | null = null
  // Call ids of tool-uses promoted to diff slices below. Their successful
  // tool-result ("File created successfully at …") would otherwise land in
  // the next round as an orphan "Result" row under every edit card — the
  // slice already shows the outcome. Error results still flow through so a
  // failed edit is visible.
  const slicedCallIds = new Set<string>()
  const rejectedSliceCallIds = new Set<string>()
  const resultByCallId = new Map<string, Extract<ChatMessagePart, { type: 'tool-result' }>>()
  for (const p of parts) {
    if (p.type === 'tool-result' && p.callId) resultByCallId.set(p.callId, p)
  }

  const flushRound = (): void => {
    if (currentRound && currentRound.length > 0) {
      out.push(
        sharedAwaitResults
          ? { kind: 'round', parts: currentRound, awaitResults: sharedAwaitResults }
          : { kind: 'round', parts: currentRound }
      )
    }
    currentRound = null
  }

  for (let i = 0; i < parts.length; i++) {
    if (droppedIndices.has(i) || skipIndices.has(i)) continue
    const part = parts[i]
    if (part.type === 'text') {
      flushRound()
      out.push({ kind: 'text', part })
      continue
    }
    if (part.type === 'error') {
      flushRound()
      out.push({ kind: 'error', part })
      continue
    }
    if (part.type === 'multiple-choice') {
      flushRound()
      out.push({ kind: 'choice', part })
      continue
    }
    if (part.type === 'binary-choice') {
      flushRound()
      out.push({ kind: 'binary-choice', part })
      continue
    }
    if (part.type === 'plan') {
      flushRound()
      out.push({ kind: 'plan', part })
      continue
    }
    if (part.type === 'diff-card') {
      flushRound()
      out.push({ kind: 'diff', part })
      continue
    }
    if (part.type === 'artifact') {
      flushRound()
      out.push({ kind: 'artifact', part })
      continue
    }
    // Agent preview screenshots (WS18-3) render inline as their own segment.
    // User-pasted images take a different path (UserMessage.vue renders those
    // directly, not via segments), so this only lights up for agent messages.
    if (part.type === 'image') {
      flushRound()
      out.push({ kind: 'image', part })
      continue
    }
    if (part.type === 'compaction-divider') {
      flushRound()
      out.push({ kind: 'compaction', part })
      continue
    }
    // Pin previews are a user-only transcript part rendered by UserMessage.vue,
    // and squad rows (job lines, route cards), Verify's stuck row and the
    // handoff system row (spec-chat-compaction) by ChatMessageItem.vue.
    if (
      part.type === 'kanban-card' ||
      part.type === 'context-card' ||
      part.type === 'squad-job-line' ||
      part.type === 'squad-route' ||
      part.type === 'squad-reaction' ||
      part.type === 'squad-ask-answer' ||
      part.type === 'verify-stuck' ||
      part.type === 'cut-off' ||
      part.type === 'handoff-link' ||
      part.type === 'handoff-divider'
    ) {
      continue
    }
    // Promote file-edit tool-uses with enough input into inline diff slices
    // (WS10-7) so each edit lands as a compact card mid-stream — not a chip.
    if (part.type === 'tool-use') {
      const files = cachedSliceFiles(part)
      if (files) {
        flushRound()
        const next = parts[parts[i + 1]?.type === 'compaction-divider' ? i + 2 : i + 1]
        const pairedResult = part.callId
          ? resultByCallId.get(part.callId)
          : next?.type === 'tool-result'
            ? next
            : undefined
        const rejected = isPermissionDenialResult(pairedResult)
        out.push({
          kind: 'diff-slice',
          files,
          toolName: part.toolName,
          ...(rejected ? { rejected: true, rejectionReason: pairedResult?.content } : {})
        })
        if (part.callId) {
          slicedCallIds.add(part.callId)
          if (rejected) rejectedSliceCallIds.add(part.callId)
        }
        continue
      }
    }
    if (
      part.type === 'tool-result' &&
      part.callId &&
      ((!part.isError && slicedCallIds.has(part.callId)) || rejectedSliceCallIds.has(part.callId))
    ) {
      continue
    }
    if (part.type === 'thinking' && !showThinking) continue
    if (!currentRound) currentRound = []
    if (part.type === 'tool-use') {
      const prev = currentRound[currentRound.length - 1]
      // Never collapse file-edit chips (path present) — each edit is distinct.
      // Nor subagent spawns: three parallel `Agent` calls are three cards,
      // each keyed to its own callId, not one "Agent ×3" chip that can only
      // ever correlate the first child (observed live 2026-09-22).
      const pairedResult = pairedByUseIndex.get(i)
      const sameTool =
        !pairedResult &&
        prev?.type === 'tool-use' &&
        prev.toolName === part.toolName &&
        !prev.filePath &&
        !part.filePath &&
        subagentSpecsFromToolUse(part.toolName, part.toolInput).length === 0
      if (sameTool) {
        prev.count = (prev.count ?? 1) + 1
        prev.summary = part.summary
        continue
      }
      currentRound.push({ ...part, count: 1 })
      if (pairedResult) currentRound.push(pairedResult)
      continue
    }
    currentRound.push(part)
  }
  flushRound()
  return out
}

/**
 * Derive renderable segments and streaming-progress signals from a chat
 * message's raw `parts` list. Extracted verbatim from ChatMessageItem.vue —
 * grouping, markdown caching, round collapse, rotation tick, and progress
 * classification are unchanged.
 */
export function useMessageSegments(msg: Ref<ChatMessage>): UseMessageSegmentsReturn {
  // Thoughts render only in Verbose. Reading the setting here makes a verbosity
  // switch recompute every message's segments, so already-rendered turns follow.
  const settingsStore = useSettingsStore()
  const showThinking = computed(() => settingsStore.get('chat.verbosityMode') === 'verbose')

  const segments = computed<Segment[]>((previous) =>
    shareSegments(previous ?? [], buildSegments(msg.value.parts, showThinking.value))
  )

  /**
   * Rendered markdown HTML per text part, served from `htmlCache` (below). On
   * each recompute only a part whose text actually changed — the streaming
   * tail — re-runs markdown-it + Shiki; completed parts keep their HTML.
   * Streaming is therefore O(1) per flush rather than O(text parts).
   *
   * `themeEpoch` is read as a reactive dependency: every theme publish (after
   * `syncMarkdownTheme` re-registers, even under an unchanged theme name)
   * forces a recompute, and the per-entry theme check invalidates stale HTML so
   * cached code blocks re-highlight under the new palette. `grammarEpoch` joins the
   * key the same way, so a fence drawn plain while its grammar loaded
   * re-highlights once it lands.
   */
  const renderedTextHtml = computed(() => {
    const theme = `${themeEpoch.value}#${grammarEpoch.value}`
    const streaming = !!msg.value.streaming
    const map = new Map<TextPart, string>()
    for (const seg of segments.value) {
      if (seg.kind !== 'text') continue
      const part = seg.part
      const key = toRaw(part)
      const text = part.text
      const cached = htmlCache.get(key)
      let html: string
      if (cached && cached.text === text && cached.theme === theme && (streaming || cached.exact)) {
        html = cached.html
      } else if (streaming && !WHOLE_FENCE_OPEN.test(text.trim())) {
        // The streaming tail (WS48-6): closed fences render once, not per flush.
        html = renderStreamingText(key, text, theme)
        const settledLength = settledCache.get(key)?.text.length ?? 0
        htmlCache.set(key, {
          text,
          theme,
          html,
          exact: settledLength === 0 || !REFERENCE_DEF.test(text)
        })
      } else {
        html = renderMarkdown(text)
        htmlCache.set(key, { text, theme, html, exact: true })
        settledCache.delete(key)
      }
      map.set(part, html)
    }
    return map
  })

  const renderedTextChunks = computed(() => {
    const theme = `${themeEpoch.value}#${grammarEpoch.value}`
    const streaming = !!msg.value.streaming
    const map = new Map<TextPart, RenderedTextChunk[]>()
    for (const seg of segments.value) {
      if (seg.kind !== 'text') continue
      const part = seg.part
      const key = toRaw(part)
      map.set(part, renderTextPartChunks(key, part.text, theme, streaming))
    }
    return map
  })

  /** Whether any segment renders in this verbosity: Quiet hides rounds. */
  const showParts = computed(() => {
    const quiet = settingsStore.get('chat.verbosityMode') === 'quiet'
    return segments.value.some((s) => !(quiet && s.kind === 'round'))
  })

  /**
   * Shown when no part is visible: the stored content (a tool-only turn keeps
   * its tool-calls note there), else, once finished, the no-output note for a
   * turn that only thought. That note is display-only: written into `content`
   * it would be replayed to the agent as a lost reply.
   */
  const fallbackContentHtml = computed(() => {
    if (msg.value.content) return renderMarkdown(msg.value.content)
    if (!msg.value.streaming && !showParts.value) {
      return renderMarkdown(NO_OUTPUT_PLACEHOLDER)
    }
    return ''
  })

  /**
   * Rounds collapse once the message finishes streaming AND the message has at
   * least one text part (i.e. we have a final response to show). Messages that
   * are pure reasoning/tool activity with no text response stay expanded so
   * they don't vanish into an opaque collapsed blob.
   */
  const isRoundCollapsed = computed(() => {
    if (msg.value.streaming) return false
    return segments.value.some((s) => s.kind === 'text')
  })

  return {
    segments,
    renderedTextHtml,
    renderedTextChunks,
    showParts,
    fallbackContentHtml,
    isRoundCollapsed,
    roundSummary
  }
}

export function roundSummary(parts: RoundInnerPart[]): string {
  let thinkingCount = 0
  let toolCount = 0
  for (const p of parts) {
    if (p.type === 'thinking') thinkingCount++
    else if (p.type === 'tool-use') toolCount += p.count ?? 1
  }
  const bits: string[] = []
  if (thinkingCount > 0) bits.push('Reasoning')
  if (toolCount > 0) bits.push(`${toolCount} tool call${toolCount === 1 ? '' : 's'}`)
  return bits.join(' · ') || 'Details'
}

export type ThinkingPart = Extract<ChatMessagePart, { type: 'thinking' }>
export type ToolUsePart = Extract<ChatMessagePart, { type: 'tool-use' }> & { count?: number }
export type ToolResultPart = Extract<ChatMessagePart, { type: 'tool-result' }>

/** Persisted result of a `kleron_delegate_await` call folded onto its spawn card. */
export interface DelegateAwaitResult {
  success: boolean
  result?: string
  error?: string
  model?: string
  durationMs?: number
  costUsd?: number
}

/** A round part grouped for card-density rendering (default / spacious). */
export type RoundGroup =
  | { kind: 'thinking'; part: ThinkingPart }
  | {
      kind: 'tool-card'
      toolUse: ToolUsePart
      result?: ToolResultPart
      thinking: ThinkingPart[]
      awaitResult?: DelegateAwaitResult
    }
  | { kind: 'tool-result'; part: ToolResultPart }

function awaitJobIdsFromInput(toolInput: Record<string, unknown> | undefined): string[] {
  if (!toolInput) return []
  const ids: string[] = []
  if (typeof toolInput.jobId === 'string' && toolInput.jobId.length > 0) {
    ids.push(toolInput.jobId)
  }
  if (Array.isArray(toolInput.jobIds)) {
    for (const id of toolInput.jobIds) {
      if (typeof id === 'string' && id.length > 0) ids.push(id)
    }
  }
  return ids
}

function parseDelegateAwaitResult(
  content: string | undefined,
  isError?: boolean
): DelegateAwaitResult | undefined {
  if (!content) return undefined
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    // A wait that ended before the job did carries no outcome yet.
    if (
      typeof parsed.success !== 'boolean' &&
      (parsed.status === 'running' || parsed.status === 'queued')
    ) {
      return undefined
    }
    const out: DelegateAwaitResult = {
      success:
        typeof parsed.success === 'boolean'
          ? parsed.success
          : !isError && typeof parsed.error !== 'string'
    }
    const result =
      typeof parsed.result === 'string'
        ? parsed.result
        : typeof parsed.output === 'string'
          ? parsed.output
          : undefined
    if (result !== undefined) out.result = result
    if (typeof parsed.error === 'string') out.error = parsed.error
    if (typeof parsed.model === 'string') out.model = parsed.model
    if (typeof parsed.durationMs === 'number') out.durationMs = parsed.durationMs
    if (typeof parsed.costUsd === 'number') out.costUsd = parsed.costUsd
    return out
  } catch {
    return undefined
  }
}

/**
 * Attach each `kleron_delegate_await` tool-card's parsed result onto the
 * earlier `kleron_delegate` spawn card with the matching `jobId`, and omit the
 * standalone await card. Awaits without an earlier spawn in the same list stay.
 */
export function foldDelegateAwaits(groups: RoundGroup[]): RoundGroup[] {
  const out: RoundGroup[] = []
  const spawnIndexByJobId = new Map<string, number>()

  for (const g of groups) {
    if (g.kind === 'tool-card') {
      if (
        isDelegateToolName(g.toolUse.toolName) &&
        subagentSpecsFromToolUse(g.toolUse.toolName, g.toolUse.toolInput).length > 0
      ) {
        const jobId = delegateJobIdFromToolResult(g.result?.content)
        const idx = out.push(g) - 1
        if (jobId) spawnIndexByJobId.set(jobId, idx)
        continue
      }
      if (kleronOp(g.toolUse.toolName) === 'delegate_await') {
        const jobIds = awaitJobIdsFromInput(g.toolUse.toolInput)
        const matchedIndices = jobIds
          .map((id) => spawnIndexByJobId.get(id))
          .filter((idx): idx is number => idx !== undefined)
        if (matchedIndices.length > 0) {
          const awaitResult = parseDelegateAwaitResult(g.result?.content, g.result?.isError)
          if (awaitResult) {
            for (const idx of matchedIndices) {
              const target = out[idx]
              if (target.kind === 'tool-card') {
                out[idx] = { ...target, awaitResult }
              }
            }
          }
          continue
        }
      }
    }
    out.push(g)
  }
  return out
}

/**
 * Pair each tool-use with its result (by callId, else next orphan result) and
 * attach any immediately preceding thinking blocks into the same card.
 * Orphan thinking / results pass through as standalone groups.
 */
export function groupRoundParts(
  parts: RoundInnerPart[],
  awaitResults?: ReadonlyMap<string, DelegateAwaitResult>
): RoundGroup[] {
  const usedResults = new Set<number>()
  const groups: RoundGroup[] = []
  let pendingThinking: ThinkingPart[] = []

  const flushThinking = (): void => {
    for (const t of pendingThinking) groups.push({ kind: 'thinking', part: t })
    pendingThinking = []
  }

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.type === 'thinking') {
      pendingThinking.push(p)
      continue
    }
    if (p.type === 'tool-use') {
      let result: ToolResultPart | undefined
      if (p.callId) {
        for (let j = i + 1; j < parts.length; j++) {
          const cand = parts[j]
          if (cand.type === 'tool-result' && cand.callId === p.callId && !usedResults.has(j)) {
            result = cand
            usedResults.add(j)
            break
          }
        }
      } else {
        for (let j = i + 1; j < parts.length; j++) {
          const cand = parts[j]
          if (cand.type === 'tool-use') break
          if (cand.type === 'tool-result' && !usedResults.has(j)) {
            result = cand
            usedResults.add(j)
            break
          }
        }
      }
      groups.push({
        kind: 'tool-card',
        toolUse: p,
        result,
        thinking: pendingThinking
      })
      pendingThinking = []
      continue
    }
    if (p.type === 'tool-result') {
      if (usedResults.has(i)) continue
      flushThinking()
      groups.push({ kind: 'tool-result', part: p })
    }
  }
  flushThinking()
  const folded = foldDelegateAwaits(groups)
  if (!awaitResults || awaitResults.size === 0) return folded
  return folded.map((g) => {
    if (
      g.kind === 'tool-card' &&
      isDelegateToolName(g.toolUse.toolName) &&
      subagentSpecsFromToolUse(g.toolUse.toolName, g.toolUse.toolInput).length > 0
    ) {
      const jobId = delegateJobIdFromToolResult(g.result?.content)
      const awaitResult = jobId ? awaitResults.get(jobId) : undefined
      if (awaitResult) return { ...g, awaitResult }
    }
    return g
  })
}

/**
 * Fold a round's groups down to the most recent `max`, so the running call is
 * always on screen. Kleron tool calls never count against the cap and never
 * fold — they carry board/wiki state the user needs to see.
 */
export function capRoundGroups(
  groups: RoundGroup[],
  max: number
): { visible: RoundGroup[]; hiddenCount: number } {
  let budget = max
  const keep = new Set<RoundGroup>()
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]
    if (g.kind === 'tool-card' && kleronOp(g.toolUse.toolName) !== null) {
      keep.add(g)
    } else if (budget > 0) {
      keep.add(g)
      budget--
    }
  }
  const visible = groups.filter((g) => keep.has(g))
  return { visible, hiddenCount: groups.length - visible.length }
}
