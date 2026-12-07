// =============================================================================
// The project model, seen from one renderer surface (WS3-16)
// =============================================================================
// Wraps the `model:*` bridge (WS3-15) for a component: the space's declared
// types, a subscription to one type's changes while it is shown, and the
// `model:changed` push filtered to that space. Nothing is cached across
// components: an inspector re-reads what it shows, so two inspectors on one
// type never disagree.
// =============================================================================

import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import {
  MODEL_PAGE_MAX,
  type ModelChange,
  type ModelQuery,
  type ModelRecord,
  type ModelState,
  type ModelType
} from '@shared/projectModel'
import { isForSpace, type SpaceId } from '@shared/spaces'
import { useIpcListener } from './useIpcListener'
import { notifyError } from '@renderer/utils/notifyError'

/** Most records the tree and timeline views read; past it they say so. */
export const MODEL_VIEW_CAP = 2000

/**
 * Every record of a query, page by page, up to {@link MODEL_VIEW_CAP}. For the
 * views that need the whole set at once (tree, timeline), not the table.
 */
export async function queryAllRecords(
  query: Omit<ModelQuery, 'limit' | 'cursor'>,
  spaceId: SpaceId | null
): Promise<{ records: ModelRecord[]; truncated: boolean }> {
  const records: ModelRecord[] = []
  let cursor: string | undefined
  do {
    const page = await window.api.modelQuery(
      { ...query, limit: MODEL_PAGE_MAX, cursor },
      spaceId ?? undefined
    )
    records.push(...page.records)
    cursor = page.nextCursor ?? undefined
  } while (cursor && records.length < MODEL_VIEW_CAP)
  return { records: records.slice(0, MODEL_VIEW_CAP), truncated: !!cursor }
}

export interface ProjectModelView {
  state: Ref<ModelState | null>
  loading: Ref<boolean>
  /** Why the model couldn't be read, when it couldn't. */
  error: Ref<string | null>
  typeById(id: string | undefined): ModelType | undefined
  reload(): Promise<void>
}

/**
 * The space's model, and changes to `typeId` while it is set. `onChange` gets
 * the type's changes from each `model:changed` push; a types change reloads the
 * model first and then calls `onChange` with an empty list, meaning "re-read".
 */
export function useProjectModel(
  spaceId: () => SpaceId | null,
  typeId: Ref<string | undefined>,
  onChange: (changes: ModelChange[]) => void
): ProjectModelView {
  const state = shallowRef<ModelState | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function reload(): Promise<void> {
    loading.value = true
    try {
      state.value = await window.api.modelState(spaceId() ?? undefined)
      error.value = null
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      loading.value = false
    }
  }

  function typeById(id: string | undefined): ModelType | undefined {
    return id ? state.value?.types.find((t) => t.id === id) : undefined
  }

  // One subscription per shown type, so SQLite is polled only while it is open (§7.4).
  let subscribed: { typeId: string; spaceId: SpaceId | null } | null = null

  function unsubscribe(): void {
    if (!subscribed) return
    const { typeId: id, spaceId: space } = subscribed
    subscribed = null
    window.api.modelUnsubscribe(id, space ?? undefined).catch((err: unknown) => {
      // The window or space is going away; main drops a closed window's subscriptions itself.
      console.debug('[inspector] unsubscribe failed', err)
    })
  }

  watch(
    typeId,
    (id) => {
      unsubscribe()
      if (!id) return
      const space = spaceId()
      subscribed = { typeId: id, spaceId: space }
      window.api.modelSubscribe(id, space ?? undefined).catch((err: unknown) =>
        notifyError({
          title: "Couldn't watch this type for changes",
          error: err,
          description: `${err instanceof Error ? err.message : String(err)}. Edits made elsewhere won't show until you reopen the inspector.`
        })
      )
    },
    { immediate: true }
  )
  onScopeDispose(unsubscribe)

  useIpcListener(window.api.onModelChanged, (event) => {
    if (!isForSpace(event, spaceId())) return
    if (event.typesChanged) {
      void reload().then(() => onChange([]))
      return
    }
    const mine = event.changes.filter((c) => c.typeId === typeId.value)
    if (mine.length) onChange(mine)
  })

  void reload()

  return { state, loading, error, typeById, reload }
}
