// Status, title and duration for one spawned subagent — shared by
// ChatSubagentCard, SubagentModal and AgentRunRow so the label/colour maps and
// the running clock live in one place.

import {
  computed,
  getCurrentScope,
  onScopeDispose,
  ref,
  watch,
  type ComputedRef,
  type Ref
} from 'vue'
import { formatDuration } from '@renderer/components/agents/runFormat'
import type { AgentBrand } from '@shared/adapters/types'
import {
  agentBrandColor,
  agentBrandIcon,
  agentBrandLabel,
  inferAgentBrandFromModel
} from '@shared/agentBrands'
import type { TailwindPaletteColor } from '@shared/uiColors'
import type { BackgroundTask } from '@shared/streamEvents'
import type { DelegateAwaitResult } from './useMessageSegments'

/** `untracked` = no live or persisted task, only the prompt parsed from the tool input. */
export type SubagentStatus = BackgroundTask['status'] | 'cancelled' | 'untracked'

/** The status to show: a job someone stopped did not fail. */
export function subagentStatus(task: BackgroundTask): SubagentStatus {
  return task.status === 'failed' && task.cancelled ? 'cancelled' : task.status
}

export const SUBAGENT_STATUS_LABELS: Record<SubagentStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  abandoned: 'Stopped waiting',
  untracked: 'Not tracked'
}

export const SUBAGENT_STATUS_COLORS: Record<
  SubagentStatus,
  'primary' | 'success' | 'error' | 'neutral'
> = {
  queued: 'neutral',
  running: 'primary',
  done: 'success',
  failed: 'error',
  cancelled: 'neutral',
  abandoned: 'neutral',
  untracked: 'neutral'
}

export const SUBAGENT_STATUS_ICONS: Record<SubagentStatus, string> = {
  queued: 'i-tabler-clock',
  running: 'i-tabler-loader-2',
  done: 'i-tabler-check',
  failed: 'i-tabler-circle-x',
  cancelled: 'i-tabler-ban',
  abandoned: 'i-tabler-robot',
  untracked: 'i-tabler-robot'
}

/** What the chat says about a delegate that ended with Kleron. */
export const LOST_DELEGATE_TEXT: Record<NonNullable<BackgroundTask['lostWhile']>, string> = {
  queued: 'Kleron closed before this job started.',
  running: 'Kleron closed while this job was running. It may have changed some files.',
  unknown: 'Kleron closed before this job finished. It may have started.'
}

/** Values parsed from the persisted tool-use input, used when the task lacks them. */
export interface SubagentFallback {
  source?: NonNullable<BackgroundTask['subagent']>['source']
  role?: string
  model?: string
  label?: string
  awaitResult?: DelegateAwaitResult
}

/**
 * Antigravity's server-side model enums (`MODEL_PLACEHOLDER_M318`). Main resolves them to labels
 * at spawn, but a run persisted before that, or spawned while the catalog loaded, hydrates with
 * the raw token, which is meaningless in a badge.
 */
const RAW_MODEL_ENUM_RE = /^MODEL_[A-Z0-9_]*$/

/**
 * Antigravity's own "same model as the parent" sentinel — the only `Model`
 * value observed live in an `invoke_subagent` payload. Not a model name, so it
 * defers to the parent's label exactly like an unresolved enum does.
 */
const INHERIT_MODEL = 'inherit'

/** Parser fillers that name no model: the CLI's `<synthetic>` line stamp and the `unknown` init fallback. */
const PLACEHOLDER_MODELS = new Set(['unknown', '<synthetic>'])

const BRAND_PREFIX_RE = /^(?:antigravity|claude|ollama|openrouter|codex|cursor|kiro|[a-z]+):/i
const DELEGATE_LABEL_PREFIX_RE = /^Delegate(?:\s*\([^)]*\))?:\s*/i

/** Undefined for anything that isn't a real model name, so callers fall through. */
export function displayableModel(model: string | undefined): string | undefined {
  if (!model) return undefined
  if (model.toLowerCase() === INHERIT_MODEL) return undefined
  if (PLACEHOLDER_MODELS.has(model.toLowerCase())) return undefined
  if (RAW_MODEL_ENUM_RE.test(model)) return undefined
  return model
}

/** Strips a leading `<brand>:` prefix from a model identifier for compact badge display. */
export function shortModelLabel(model: string | undefined | null): string | undefined {
  const trimmed = model?.trim()
  if (!trimmed) return undefined
  const stripped = trimmed.replace(BRAND_PREFIX_RE, '')
  return stripped.length > 0 ? stripped : undefined
}

/** Display name for a model id or alias; undefined when unknown (see `agentModelLabel`). */
export type ModelLabelFn = (model: string | null | undefined) => string | undefined

/** A subagent's model as shown: its display name when known, else the brand-stripped id. */
export function subagentModelName(
  model: string | undefined,
  modelLabel?: ModelLabelFn
): string | undefined {
  return modelLabel?.(model) ?? shortModelLabel(model)
}

/** Resolve the delegated agent's brand from its routed/reported model, spawn source, or parent. */
export function subagentBrand(
  task: BackgroundTask | undefined,
  fallback?: SubagentFallback,
  parentBrand?: AgentBrand
): AgentBrand | undefined {
  const candidates = [
    displayableModel(task?.route?.model),
    displayableModel(task?.subagent?.model),
    displayableModel(fallback?.awaitResult?.model),
    displayableModel(fallback?.model)
  ]
  for (const candidate of candidates) {
    const inferred = inferAgentBrandFromModel(candidate)
    if (inferred) return inferred
  }
  const source = task?.subagent?.source ?? fallback?.source
  if (source === 'claude-native') return 'claude'
  if (source === 'codex-native') return 'openai'
  if (source === 'antigravity-native') return 'antigravity'
  return source === 'kleron-delegate' ? undefined : parentBrand
}

/** Normalizes a raw task label or prompt into a single-line title without `Delegate (model):` noise. */
export function cleanSubagentTitle(
  raw: string | undefined | null,
  maxLength = 60
): string | undefined {
  if (!raw) return undefined
  const withoutPrefix = raw.trimStart().replace(DELEGATE_LABEL_PREFIX_RE, '')
  const firstLine = withoutPrefix
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  if (!firstLine) return undefined
  const cleaned = firstLine
    .replace(/^[#>*\-`\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return undefined
  if (cleaned.length <= maxLength) return cleaned
  const slice = cleaned.slice(0, maxLength)
  const lastSpace = slice.lastIndexOf(' ')
  const cut = lastSpace > 0 ? slice.slice(0, lastSpace) : slice
  return `${cut.trimEnd()}…`
}

export function subagentTitle(
  task: BackgroundTask | undefined,
  fallback?: SubagentFallback
): string {
  return (
    fallback?.label ||
    task?.subagent?.role ||
    fallback?.role ||
    cleanSubagentTitle(task?.label) ||
    'Subagent'
  )
}

/** Takes `nowMs` so a list of rows can share one clock instead of one interval each. */
export function subagentDuration(task: BackgroundTask | undefined, nowMs: number): string {
  // A job that ended with Kleron has no known end.
  if (!task?.startedAt || task.status === 'queued' || task.lostWhile) return ''
  const endMs = task.status === 'running' ? nowMs : (task.finishedAt ?? task.startedAt)
  return formatDuration(new Date(task.startedAt).toISOString(), new Date(endMs).toISOString())
}

function formatAwaitDuration(durationMs: number | undefined): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return ''
  return durationMs < 1000 ? `${durationMs}ms` : `${Math.round(durationMs / 1000)}s`
}

/** Module-level ref-counted clock shared by subagent and run timers. */
let sharedNowTimer: ReturnType<typeof setInterval> | null = null
let sharedNowSubscribers = 0
const sharedNow = ref(Date.now())

function subscribeSharedNow(): () => void {
  if (sharedNowSubscribers === 0) {
    sharedNow.value = Date.now()
    sharedNowTimer = setInterval(() => {
      sharedNow.value = Date.now()
    }, 1000)
  }
  sharedNowSubscribers++

  let unsubscribed = false
  return () => {
    if (unsubscribed) return
    unsubscribed = true
    sharedNowSubscribers--
    if (sharedNowSubscribers <= 0) {
      sharedNowSubscribers = 0
      if (sharedNowTimer !== null) {
        clearInterval(sharedNowTimer)
        sharedNowTimer = null
      }
    }
  }
}

/**
 * Returns a shared `Ref<number>` updated every second by a single `setInterval`.
 * Starts when the first subscriber registers and is cleared when the last one
 * unsubscribes (via `onScopeDispose` when called inside an active effect scope).
 */
export function useSharedNow(): Ref<number> {
  const unsubscribe = subscribeSharedNow()
  if (getCurrentScope()) {
    onScopeDispose(unsubscribe)
  }
  return sharedNow
}

/** The shared clock, subscribed only while `active()` is true. */
export function useSharedNowWhile(active: () => boolean): Ref<number> {
  let unsubscribe: (() => void) | null = null
  const stop = (): void => {
    unsubscribe?.()
    unsubscribe = null
  }
  watch(
    active,
    (on) => {
      if (on && unsubscribe === null) unsubscribe = subscribeSharedNow()
      else if (!on) stop()
    },
    { immediate: true }
  )
  if (getCurrentScope()) onScopeDispose(stop)
  return sharedNow
}

/**
 * Call from `setup()`. `task`/`fallback` are getters so the computeds track a
 * prop or store lookup. The 1s clock runs only while the task is running and
 * `visible()` is true (the modal stays mounted while closed).
 */
export function useSubagentStatus(
  task: () => BackgroundTask | undefined,
  fallback?: () => SubagentFallback | undefined,
  visible: () => boolean = () => true,
  /** The spawning session's own model — shown when the child declares
   *  `inherit` or an enum that was never resolved to a label. */
  parentModel: () => string | undefined = () => undefined,
  /** Display name for a model id or alias (`chatStore.modelLabel`); omitted → the raw id. */
  modelLabel?: ModelLabelFn,
  /** The spawning session's brand, used when a native subagent inherits its parent. */
  parentBrand: () => AgentBrand | undefined = () => undefined
): {
  status: ComputedRef<SubagentStatus>
  isRunning: ComputedRef<boolean>
  statusLabel: ComputedRef<string>
  statusColor: ComputedRef<(typeof SUBAGENT_STATUS_COLORS)[SubagentStatus]>
  title: ComputedRef<string>
  role: ComputedRef<string | undefined>
  model: ComputedRef<string | undefined>
  brand: ComputedRef<AgentBrand | undefined>
  brandIcon: ComputedRef<string>
  brandLabel: ComputedRef<string | undefined>
  brandColor: ComputedRef<TailwindPaletteColor | undefined>
  durationLabel: ComputedRef<string>
} {
  const status = computed<SubagentStatus>(() => {
    const t = task()
    if (t) return subagentStatus(t)
    const awaitRes = fallback?.()?.awaitResult
    if (awaitRes) return awaitRes.success ? 'done' : 'failed'
    return 'untracked'
  })
  const isRunning = computed(() => status.value === 'running')

  const now = useSharedNowWhile(() => isRunning.value && visible())

  const brand = computed(() => subagentBrand(task(), fallback?.(), parentBrand()))

  return {
    status,
    isRunning,
    statusLabel: computed(() =>
      task()?.lostWhile ? 'Interrupted' : SUBAGENT_STATUS_LABELS[status.value]
    ),
    statusColor: computed(() => SUBAGENT_STATUS_COLORS[status.value]),
    title: computed(() => subagentTitle(task(), fallback?.())),
    role: computed(() => task()?.subagent?.role ?? fallback?.()?.role),
    // `inherit` and unresolved enums are skipped rather than shown, so the
    // badge lands on the parent's real model instead of `MODEL_PLACEHOLDER_M318`.
    model: computed(() =>
      subagentModelName(
        displayableModel(task()?.route?.model) ??
          displayableModel(task()?.subagent?.model) ??
          displayableModel(fallback?.()?.awaitResult?.model) ??
          displayableModel(fallback?.()?.model) ??
          ((task()?.subagent?.source ?? fallback?.()?.source) === 'codex-native'
            ? undefined
            : displayableModel(parentModel())),
        modelLabel
      )
    ),
    brand,
    brandIcon: computed(
      () => (brand.value ? agentBrandIcon(brand.value) : undefined) ?? 'i-tabler-robot'
    ),
    brandLabel: computed(() => (brand.value ? agentBrandLabel(brand.value) : undefined)),
    brandColor: computed(() => (brand.value ? agentBrandColor(brand.value) : undefined)),
    durationLabel: computed(
      () =>
        subagentDuration(task(), now.value) ||
        formatAwaitDuration(fallback?.()?.awaitResult?.durationMs)
    )
  }
}
