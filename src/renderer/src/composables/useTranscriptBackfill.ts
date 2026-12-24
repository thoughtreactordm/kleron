import { computed, nextTick, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'

/**
 * Mounts a transcript newest-first: the newest `tail` rows at once and older rows `chunk` at a
 * time in idle callbacks, so mounting a whole window cannot block the renderer for up to ~800 ms.
 * The boundary is the oldest mounted row's id, so appends and prepends leave it alone.
 */
export interface TranscriptBackfillOptions {
  /** Rows mounted straight away. */
  tail?: number
  /** Rows mounted per idle callback. */
  chunk?: number
  /** Changes when the list shows another thread: restart from the tail. */
  resetKey?: () => unknown
  /** Called once a backfilled chunk is in the DOM. */
  onChunk?: () => void
  schedule?: (fn: () => void) => number
  cancel?: (handle: number) => void
}

export interface TranscriptBackfill<T> {
  /** The rows to render: the full list once backfill is done. */
  visible: ComputedRef<readonly T[]>
  /** Mount everything from the row with `id` onward, now (a revealed message). */
  ensureMounted: (id: string) => void
}

export const BACKFILL_TAIL = 6
export const BACKFILL_CHUNK = 4

type IdleWindow = {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
  cancelIdleCallback?: (handle: number) => void
}

function defaultSchedule(fn: () => void): number {
  const w = globalThis as IdleWindow
  // The timeout keeps a busy renderer from starving the backfill indefinitely.
  if (typeof w.requestIdleCallback === 'function')
    return w.requestIdleCallback(fn, { timeout: 500 })
  return setTimeout(fn, 16) as unknown as number
}

function defaultCancel(handle: number): void {
  const w = globalThis as IdleWindow
  if (typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(handle)
  else clearTimeout(handle)
}

export function useTranscriptBackfill<T>(
  rows: Ref<readonly T[]>,
  idOf: (row: T) => string,
  options: TranscriptBackfillOptions = {}
): TranscriptBackfill<T> {
  const tail = options.tail ?? BACKFILL_TAIL
  const chunk = options.chunk ?? BACKFILL_CHUNK
  const schedule = options.schedule ?? defaultSchedule
  const cancel = options.cancel ?? defaultCancel

  /** Oldest mounted row; `null` mounts every row. */
  const boundaryId = ref<string | null>(null)
  let pending: number | null = null

  function indexOf(id: string): number {
    return rows.value.findIndex((r) => idOf(r) === id)
  }

  function stop(): void {
    if (pending !== null) cancel(pending)
    pending = null
  }

  /** Move the boundary to `index`; the first row means everything is mounted. */
  function setBoundary(index: number): void {
    boundaryId.value = index <= 0 ? null : idOf(rows.value[index])
  }

  function step(): void {
    pending = null
    const id = boundaryId.value
    if (id === null) return
    const index = indexOf(id)
    setBoundary(index < 0 ? 0 : index - chunk)
    void nextTick(() => options.onChunk?.())
    if (boundaryId.value !== null) pending = schedule(step)
  }

  function start(): void {
    stop()
    const count = rows.value.length
    if (count <= tail) {
      boundaryId.value = null
      return
    }
    setBoundary(count - tail)
    pending = schedule(step)
  }

  watch(
    () => [options.resetKey?.(), rows.value.length > 0] as const,
    ([key, filled], prev) => {
      const switched = prev !== undefined && prev[0] !== key
      const filledNow = filled && (prev === undefined || !prev[1])
      if (switched || filledNow) start()
    },
    { immediate: true }
  )

  onScopeDispose(stop)

  const visible = computed<readonly T[]>(() => {
    const id = boundaryId.value
    if (id === null) return rows.value
    const index = indexOf(id)
    return index <= 0 ? rows.value : rows.value.slice(index)
  })

  function ensureMounted(id: string): void {
    const boundary = boundaryId.value
    if (boundary === null) return
    const target = indexOf(id)
    if (target < 0) return
    if (target < indexOf(boundary)) setBoundary(target)
    if (boundaryId.value === null) stop()
  }

  return { visible, ensureMounted }
}
