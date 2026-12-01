// Shared find-in-files state. Listeners register once on the first runFind
// and are never removed: this module lives as long as the window.

import { ref, shallowRef } from 'vue'
import type { SearchDoneEvent, SearchMatch, SearchResultsEvent } from '@shared/search'
import { notifyError } from '@renderer/utils/notifyError'

/** Matches for one file, keyed by absolute path. */
export interface FindFileGroup {
  key: string
  rootId: string
  rootPath: string
  file: string
  absPath: string
  matches: SearchMatch[]
}

export const findQuery = ref('')
export const findIsRegex = ref(false)
export const findCaseSensitive = ref(false)
export const findWholeWord = ref(false)
export const findInclude = ref('')
export const findExclude = ref('')
export const findStatus = ref<'idle' | 'searching' | 'done' | 'error'>('idle')
export const findError = ref<string | null>(null)
export const findGroups = shallowRef<FindFileGroup[]>([])
export const findTotals = ref({
  matches: 0,
  files: 0,
  truncated: false,
  durationMs: 0
})
export const findFocusRequest = ref(0)

let currentId: string | null = null
let runSerial = 0
let subscribed = false
const groupIndex = new Map<string, FindFileGroup>()
let groupOrder: FindFileGroup[] = []

function splitGlobs(raw: string): string[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
}

function resetResults(): void {
  groupIndex.clear()
  groupOrder = []
  findGroups.value = []
  findTotals.value = { matches: 0, files: 0, truncated: false, durationMs: 0 }
  findError.value = null
}

function cancelCurrent(): void {
  const id = currentId
  if (!id) return
  currentId = null
  void window.api.searchCancel(id).catch(() => {
    // Best-effort: onResults already drops batches for a search that isn't current.
  })
}

function onResults(event: SearchResultsEvent): void {
  if (event.searchId !== currentId) return
  for (const match of event.matches) {
    let group = groupIndex.get(match.absPath)
    if (!group) {
      group = {
        key: match.absPath,
        rootId: match.rootId,
        rootPath: match.rootPath,
        file: match.file,
        absPath: match.absPath,
        matches: []
      }
      groupIndex.set(match.absPath, group)
      groupOrder.push(group)
    }
    group.matches.push(match)
  }
  findGroups.value = [...groupOrder]
  findTotals.value = {
    ...findTotals.value,
    matches: findTotals.value.matches + event.matches.length,
    files: groupOrder.length
  }
}

function onDone(event: SearchDoneEvent): void {
  if (event.searchId !== currentId) return
  currentId = null
  const { matches, files, durationMs } = event.stats
  findTotals.value = { matches, files, truncated: event.truncated, durationMs }
  if (event.error) {
    findStatus.value = 'error'
    findError.value = event.error
    return
  }
  if (event.cancelled) {
    if (!findQuery.value.trim()) findStatus.value = 'idle'
    return
  }
  findStatus.value = 'done'
}

/** Run the current query. An empty query cancels and clears results. */
export async function runFind(): Promise<void> {
  if (!subscribed) {
    subscribed = true
    window.api.onSearchResults(onResults)
    window.api.onSearchDone(onDone)
  }
  const query = findQuery.value.trim()
  if (!query) {
    cancelFind()
    resetResults()
    findStatus.value = 'idle'
    return
  }

  const serial = ++runSerial
  cancelCurrent()
  resetResults()
  findStatus.value = 'searching'
  let searchId: string
  try {
    searchId = await window.api.searchStart({
      query,
      isRegex: findIsRegex.value,
      caseSensitive: findCaseSensitive.value,
      wholeWord: findWholeWord.value,
      include: splitGlobs(findInclude.value),
      exclude: splitGlobs(findExclude.value)
    })
  } catch (error) {
    if (serial !== runSerial) return
    findStatus.value = 'error'
    findError.value = error instanceof Error ? error.message : String(error)
    notifyError({ title: 'Find in files failed', error })
    return
  }
  if (serial !== runSerial) {
    void window.api.searchCancel(searchId).catch(() => {
      // Best-effort: this search was never made current, so its results are dropped.
    })
    return
  }
  currentId = searchId
}

/** Cancel the active search. Idle only when a search was in progress. */
export function cancelFind(): void {
  runSerial++
  cancelCurrent()
  if (findStatus.value === 'searching') findStatus.value = 'idle'
}

/** Cancel and clear results. Query and search options are kept. */
export function clearFind(): void {
  cancelFind()
  resetResults()
  findStatus.value = 'idle'
}

/** Seed the query from the first trimmed line (max 200), focus, and run. */
export function prefillFind(text: string): void {
  const firstLine = (text.split(/\r?\n/, 1)[0] ?? '').trim().slice(0, 200)
  if (firstLine) findQuery.value = firstLine
  requestFindFocus()
  void runFind()
}

/** Ask the pane to focus its query input. */
export function requestFindFocus(): void {
  findFocusRequest.value++
}
