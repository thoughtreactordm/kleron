// =============================================================================
// Whole-set record loading for the tree and timeline views (WS3-19)
// =============================================================================
// The table pages; a tree or a timeline needs every record at once to place
// each one. This reads the whole type (up to MODEL_VIEW_CAP), re-reads on each
// `model:changed` batch the panel passes down, and keeps the selected record
// for the shared toolbar (add to chat, open).
// =============================================================================

import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import { BODY_FIELD, type ModelRecord, type ModelSort, type ModelType } from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'
import { queryAllRecords } from '@renderer/composables/useProjectModel'
import { notifyError } from '@renderer/utils/notifyError'

export function useInspectorRecords(opts: {
  type: () => ModelType
  spaceId: () => SpaceId | null
  changes: () => { seq: number } | null
  selectedId: () => string | undefined
  sort: () => ModelSort[] | undefined
}): {
  records: Ref<ModelRecord[]>
  loading: Ref<boolean>
  truncated: Ref<boolean>
  selected: Ref<ModelRecord | undefined>
} {
  const records = shallowRef<ModelRecord[]>([])
  const loading = ref(false)
  const truncated = ref(false)
  let version = 0

  async function load(): Promise<void> {
    const mine = ++version
    loading.value = true
    try {
      const result = await queryAllRecords(
        { typeId: opts.type().id, sort: opts.sort() },
        opts.spaceId()
      )
      if (mine !== version) return
      records.value = result.records
      truncated.value = result.truncated
    } catch (error) {
      if (mine !== version) return
      notifyError({ title: `Couldn't read ${opts.type().label} records`, error })
    } finally {
      if (mine === version) loading.value = false
    }
  }

  watch(
    () => [opts.type().id, opts.sort(), opts.changes()?.seq],
    () => void load(),
    { immediate: true, deep: true }
  )

  const selected = computed(() => records.value.find((r) => r.ref.recordId === opts.selectedId()))

  return { records, loading, truncated, selected }
}

/** The first line of a front-matter body, for a timeline or tree subtitle. */
export function bodyExcerpt(record: ModelRecord, max = 120): string | undefined {
  const body = record.data[BODY_FIELD]
  if (typeof body !== 'string') return undefined
  const line = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'))
  if (!line) return undefined
  return line.length > max ? `${line.slice(0, max)}…` : line
}

/**
 * Click selects; a second click on the same record within 400 ms opens it.
 * The table, tree and timeline share it, so a record opens the same way in each.
 */
export function selectOrOpen(
  select: (record: ModelRecord) => void,
  open: (record: ModelRecord) => void
): (record: ModelRecord) => void {
  let last: { id: string; at: number } | null = null
  return (record) => {
    const id = record.ref.recordId
    const now = Date.now()
    if (last && last.id === id && now - last.at < 400) {
      last = null
      open(record)
      return
    }
    last = { id, at: now }
    select(record)
  }
}
