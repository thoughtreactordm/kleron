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

/**
 * Parts that draw as a segment of their own. Each one ends the round before it, so a call and its
 * result on either side of one have to be paired across it.
 */
const SEGMENT_KINDS = {
  text: 'text',
  error: 'error',
  'multiple-choice': 'choice',
  'binary-choice': 'binary-choice',
  plan: 'plan',
  'diff-card': 'diff',
  artifact: 'artifact',
  // Agent screenshots. UserMessage.vue draws pasted images itself, not through segments.
  image: 'image',
  'compaction-divider': 'compaction'
} as const satisfies Partial<Record<ChatMessagePart['type'], Segment['kind']>>

type SegmentPart = Extract<ChatMessagePart, { type: keyof typeof SEGMENT_KINDS }>

function isSegmentPart(part: ChatMessagePart): part is SegmentPart {
  return part.type in SEGMENT_KINDS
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
  renderedTextChunks: ComputedRef<Map<TextPart, RenderedTextChunk[]>>
  /** Whether any segment is visible in the current verbosity (else the fallback shows). */
  showParts: ComputedRef<boolean>
  fallbackContentHtml: ComputedRef<string>
  isRoundCollapsed: ComputedRef<boolean>
  /** The thought being written now: the last part of a reply that is still streaming. */
  runningThought: ComputedRef<ThinkingPart | null>
  roundSummary: (parts: RoundInnerPart[]) => string
}

// Both caches key on the raw part, so an entry survives the streaming proxy to frozen-object swap
// at turn end and component remounts. Parts are never mutated in place except for text and
// thinking appends, which the chunk entry validates against.

/** A whole-message ```markdown wrapper, which `renderMarkdown` unwraps. */
const WHOLE_FENCE_OPEN = /^```(?:markdown|md)\s*\n/i
/** Link reference definitions are the one construct markdown resolves across blocks. */
const REFERENCE_DEF = /^ {0,3}\[[^\]\n]+\]:/m

/**
 * Chunk cache behind `renderedTextChunks`: settled blocks stay rendered once and keyed stably, so
 * Vue never tears down or re-animates a completed block while the tail grows.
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

/**
 * Tool-use parts and results paired from a later round are cloned per build, so compare those by
 * value.
 */
function shareRoundPart(prev: RoundInnerPart, next: RoundInnerPart): RoundInnerPart {
  if (prev === next) return prev
  return prev.type === next.type && next.type !== 'thinking' && shallowEqual(prev, next)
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
    return prevSlice.files === next.files &&
      prevSlice.toolName === next.toolName &&
      prevSlice.rejected === next.rejected &&
      prevSlice.rejectionReason === next.rejectionReason
      ? prev
      : next
  }
  return (prev as { part: unknown }).part === next.part ? prev : next
}

/**
 * Keeps unchanged segments identical across recomputes. Each new part rebuilds the list, but
 * MessageParts' children re-render only when their props change identity, so settled rounds,
 * slices and text stay put while the growing tail updates.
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
      sameAwaitResult(p.awaitResult, next.awaitResult)
    return same ? prev : next
  }
  if (next.kind === 'thinking') {
    const p = prev as Extract<RoundGroup, { kind: 'thinking' }>
    return shareArray(p.parts, next.parts, (a, b) => (a === b ? a : b)) === p.parts ? prev : next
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
 * Pairs tool-use and tool-result parts across rounds: interim assistant text can split a
 * `run_command` call from its result. A pending placeholder result can be superseded by a later
 * terminal one. Returns the result per tool-use index and the redundant parts to drop.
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
    // An edit draws as its own card and keeps its own result, so it only ends the round.
    if (isSegmentPart(part) || (part.type === 'tool-use' && cachedSliceFiles(part))) {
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
 * Groups parts into segments: `text` and `multiple-choice` pass through, and consecutive
 * `thinking`, `tool-use` and `tool-result` parts collapse into one `round`. Thinking joins a round
 * only under `showThinking` (Verbose); otherwise it is skipped, so stored parts are untouched.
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
  // Call ids of tool-uses promoted to diff slices. Their successful tool-result would otherwise
  // land as an orphan Result row under each edit card, since the slice already shows the outcome.
  // Error results still flow through so a failed edit is visible.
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
    if (isSegmentPart(part)) {
      flushRound()
      out.push({ kind: SEGMENT_KINDS[part.type], part } as Segment)
      continue
    }
    // Pin previews are a user-only transcript part rendered by UserMessage.vue; squad rows (job
    // lines, route cards), Verify's stuck row and the handoff system row are rendered by
    // ChatMessageItem.vue.
    if (
      part.type === 'kanban-card' ||
      part.type === 'context-card' ||
      part.type === 'squad-job-line' ||
      part.type === 'squad-route' ||
      part.type === 'squad-reaction' ||
      part.type === 'squad-ask-answer' ||
      part.type === 'squad-job-link' ||
      part.type === 'verify-stuck' ||
      part.type === 'cut-off' ||
      part.type === 'auto-continue' ||
      part.type === 'handoff-link' ||
      part.type === 'handoff-divider'
    ) {
      continue
    }
    // Promote file-edit tool-uses with enough input into inline diff slices so each edit lands as
    // a compact card mid-stream, not a chip.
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
      // Never collapse file-edit chips (path present), since each edit is distinct. Nor subagent
      // spawns: each parallel `Agent` call keeps its own card keyed by callId, because one
      // collapsed chip could only correlate the first child.
      const pairedResult = pairedByUseIndex.get(i)
      // Parallel calls with results stay apart: a merged chip keeps one call's name beside
      // another's result and leaves the second result without a row.
      const hasResult = (callId?: string): boolean => !!callId && resultByCallId.has(callId)
      const sameTool =
        !pairedResult &&
        prev?.type === 'tool-use' &&
        !hasResult(prev.callId) &&
        !hasResult(part.callId) &&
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
 * Derives renderable segments and streaming-progress signals from a chat message's raw `parts`
 * list.
 */
export function useMessageSegments(msg: Ref<ChatMessage>): UseMessageSegmentsReturn {
  // Thoughts render only in Verbose. Reading the setting here makes a verbosity
  // switch recompute every message's segments, so already-rendered turns follow.
  const settingsStore = useSettingsStore()
  const showThinking = computed(() => settingsStore.get('chat.verbosityMode') === 'verbose')

  const segments = computed<Segment[]>((previous) =>
    shareSegments(previous ?? [], buildSegments(msg.value.parts, showThinking.value))
  )

  // `themeEpoch` and `grammarEpoch` are read as dependencies, so a theme publish or a newly loaded
  // grammar re-highlights cached code.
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
   * Shown when no part is visible: the stored content, else, once finished, the no-output note.
   * That note is display-only: written into `content` it would be replayed to the agent as a lost
   * reply.
   */
  const fallbackContentHtml = computed(() => {
    if (msg.value.content) return renderMarkdown(msg.value.content)
    if (!msg.value.streaming && !showParts.value) {
      return renderMarkdown(NO_OUTPUT_PLACEHOLDER)
    }
    return ''
  })

  /**
   * Rounds collapse once the message finishes streaming and has at least one text part, the final
   * response to show. Pure reasoning or tool activity with no text stays expanded so it doesn't
   * vanish into an opaque collapsed blob.
   */
  const isRoundCollapsed = computed(() => {
    if (msg.value.streaming) return false
    return segments.value.some((s) => s.kind === 'text')
  })

  const runningThought = computed(() => {
    const last = msg.value.streaming ? msg.value.parts?.at(-1) : undefined
    return last?.type === 'thinking' ? last : null
  })

  return {
    segments,
    renderedTextChunks,
    showParts,
    fallbackContentHtml,
    isRoundCollapsed,
    runningThought,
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
  | { kind: 'thinking'; parts: ThinkingPart[] }
  | {
      kind: 'tool-card'
      toolUse: ToolUsePart
      result?: ToolResultPart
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
 * Pair each tool-use with its result (by callId, else next orphan result).
 * Unpaired results and thoughts get a row of their own, where they happened;
 * thoughts that follow each other share one.
 */
export function groupRoundParts(
  parts: RoundInnerPart[],
  awaitResults?: ReadonlyMap<string, DelegateAwaitResult>
): RoundGroup[] {
  const usedResults = new Set<number>()
  const groups: RoundGroup[] = []

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (p.type === 'thinking') {
      const last = groups.at(-1)
      if (last?.kind === 'thinking') last.parts.push(p)
      else groups.push({ kind: 'thinking', parts: [p] })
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
      groups.push({ kind: 'tool-card', toolUse: p, result })
      continue
    }
    if (p.type === 'tool-result') {
      if (usedResults.has(i)) continue
      groups.push({ kind: 'tool-result', part: p })
    }
  }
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
 * Keeps the last `max` calls, so the running one is always on screen. Kleron's own calls carry
 * board and wiki state, so they never fold or count; a thought goes with the call after it.
 */
export function capRoundGroups(
  groups: RoundGroup[],
  max: number
): { visible: RoundGroup[]; hiddenCount: number } {
  let budget = max
  const keep = new Set<RoundGroup>()
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]
    if (g.kind === 'thinking') {
      if (i === groups.length - 1 || keep.has(groups[i + 1])) keep.add(g)
    } else if (g.kind === 'tool-card' && kleronOp(g.toolUse.toolName) !== null) {
      keep.add(g)
    } else if (budget > 0) {
      keep.add(g)
      budget--
    }
  }
  const visible = groups.filter((g) => keep.has(g))
  const hiddenCount = groups.filter((g) => g.kind !== 'thinking' && !keep.has(g)).length
  return { visible, hiddenCount }
}
