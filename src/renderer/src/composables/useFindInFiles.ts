// Shared find-in-files state. Listeners register once on the first runFind
// and are never removed: this module lives as long as the window.

import { ref, shallowRef } from 'vue'
import type { SearchDoneEvent, SearchMatch, SearchResultsEvent } from '@shared/search'
import { notifyError } from '@renderer/utils/notifyError'
import { useCodeStore } from '@renderer/stores/code'
import {
  replaceAllInContent,
  replaceLineMatchInContent,
  type ReplaceOptions
} from '@renderer/utils/replaceInFiles'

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

export interface ReplaceSnapshotEntry {
  absPath: string
  file: string
  previousContent: string
  wasDirty: boolean
}

export interface ReplaceSnapshot {
  totalMatches: number
  fileCount: number
  truncated?: boolean
  entries: ReplaceSnapshotEntry[]
}

export const replaceText = ref('')
export const replaceExpanded = ref(false)
export const replaceBusy = ref(false)
export const replaceFocusRequest = ref(0)
export const lastReplaceSnapshot = shallowRef<ReplaceSnapshot | null>(null)

let currentId: string | null = null
let runSerial = 0
let subscribed = false
const groupIndex = new Map<string, FindFileGroup>()
let groupOrder: FindFileGroup[] = []

function currentReplaceOptions(): ReplaceOptions {
  return {
    query: findQuery.value,
    isRegex: findIsRegex.value,
    caseSensitive: findCaseSensitive.value,
    wholeWord: findWholeWord.value
  }
}

async function readFileOrDirtyBuffer(
  absPath: string
): Promise<{ content: string; wasDirty: boolean }> {
  const codeStore = useCodeStore()
  const dirty = codeStore.unsavedBufferFor(absPath)
  if (dirty !== null) return { content: dirty, wasDirty: true }
  const content = await window.api.fsReadFile(absPath)
  return { content, wasDirty: false }
}

async function writeFileOrDirtyBuffer(
  absPath: string,
  content: string,
  wasDirty: boolean
): Promise<void> {
  const codeStore = useCodeStore()
  if (wasDirty && codeStore.applyBufferEdit(absPath, content)) return
  await window.api.fsWriteFile(absPath, content)
  codeStore.adoptExternalWrite(absPath, content)
}

/** Expand the replace pane, optionally seed the query, and ask for focus. */
export function focusReplaceInFiles(initialQuery?: string): void {
  replaceExpanded.value = true
  if (initialQuery !== undefined && initialQuery.length > 0) {
    findQuery.value = initialQuery
    void runFind()
  }
  replaceFocusRequest.value++
}

/** Drop the single-undo snapshot for Replace-in-Files. */
export function clearReplaceSnapshot(): void {
  lastReplaceSnapshot.value = null
}

/**
 * Replace the single search match on the given line of the given file. A
 * 1-entry undo snapshot is recorded only if the replacement actually lands, so
 * a no-op leaves the previous undo (if any) intact.
 */
export async function replaceSingleMatch(
  group: FindFileGroup,
  match: SearchMatch
): Promise<boolean> {
  if (replaceBusy.value || !findQuery.value) return false
  replaceBusy.value = true
  try {
    const { content, wasDirty } = await readFileOrDirtyBuffer(group.absPath)
    const { nextContent, replaced } = replaceLineMatchInContent(
      content,
      match.line,
      match.column,
      replaceText.value,
      currentReplaceOptions()
    )
    if (!replaced) return false
    lastReplaceSnapshot.value = {
      totalMatches: 1,
      fileCount: 1,
      entries: [
        {
          absPath: group.absPath,
          file: group.file,
          previousContent: content,
          wasDirty
        }
      ]
    }
    await writeFileOrDirtyBuffer(group.absPath, nextContent, wasDirty)
    void runFind()
    return true
  } catch (err) {
    notifyError({
      title: 'Replace failed',
      description: err instanceof Error ? err.message : String(err)
    })
    return false
  } finally {
    replaceBusy.value = false
  }
}

/**
 * Replace every match across the current result groups. Groups are deduplicated
 * by absolute path so a file with multiple groups (shouldn't happen, but) is
 * only read/written once. Returns the recorded undo snapshot on success, or
 * `null` when nothing changed / the operation was refused.
 *
 * On failure, if any entries were already written to disk, the snapshot for
 * those entries is preserved in `lastReplaceSnapshot` so the user can still
 * undo the partial replace.
 */
export async function replaceAllMatches(): Promise<ReplaceSnapshot | null> {
  if (replaceBusy.value || !findQuery.value || findGroups.value.length === 0) return null
  replaceBusy.value = true
  const entries: ReplaceSnapshotEntry[] = []
  let totalMatches = 0
  try {
    const seen = new Set<string>()
    const groups = findGroups.value
    for (const group of groups) {
      if (seen.has(group.absPath)) continue
      seen.add(group.absPath)
      const { content, wasDirty } = await readFileOrDirtyBuffer(group.absPath)
      const { nextContent, count } = replaceAllInContent(
        content,
        replaceText.value,
        currentReplaceOptions()
      )
      if (count === 0) continue
      entries.push({
        absPath: group.absPath,
        file: group.file,
        previousContent: content,
        wasDirty
      })
      totalMatches += count
      await writeFileOrDirtyBuffer(group.absPath, nextContent, wasDirty)
    }
    if (entries.length === 0) return null
    const snapshot: ReplaceSnapshot = {
      totalMatches,
      fileCount: entries.length,
      truncated: findTotals.value.truncated,
      entries
    }
    lastReplaceSnapshot.value = snapshot
    void runFind()
    return snapshot
  } catch (err) {
    // Preserve partial progress in the undo snapshot so the user can revert.
    if (entries.length > 0) {
      lastReplaceSnapshot.value = {
        totalMatches,
        fileCount: entries.length,
        truncated: findTotals.value.truncated,
        entries
      }
    }
    notifyError({
      title: 'Replace all failed',
      description: err instanceof Error ? err.message : String(err)
    })
    return null
  } finally {
    replaceBusy.value = false
  }
}

/** Restore the previous content of every file in the last Replace snapshot. */
export async function undoLastReplace(): Promise<boolean> {
  const snapshot = lastReplaceSnapshot.value
  if (!snapshot || replaceBusy.value) return false
  replaceBusy.value = true
  const skipped: string[] = []
  try {
    const codeStore = useCodeStore()
    for (const entry of snapshot.entries) {
      if (entry.wasDirty && codeStore.unsavedBufferFor(entry.absPath) === null) {
        // The dirty tab was saved or closed since Replace All; overwriting disk
        // would clobber newer edits, so leave it untouched.
        skipped.push(entry.file)
        continue
      }
      await writeFileOrDirtyBuffer(entry.absPath, entry.previousContent, entry.wasDirty)
    }
    lastReplaceSnapshot.value = null
    void runFind()
    if (skipped.length > 0) {
      notifyError({
        title: 'Some dirty tabs were skipped on undo',
        description: `Closed or already-saved buffers were left untouched to avoid overwriting newer edits: ${skipped.join(', ')}`
      })
    }
    return true
  } catch (err) {
    notifyError({
      title: 'Undo replace failed',
      description: err instanceof Error ? err.message : String(err)
    })
    return false
  } finally {
    replaceBusy.value = false
  }
}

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
