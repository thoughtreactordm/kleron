import { defineStore } from 'pinia'
import { computed } from 'vue'
import type { EditorView } from '@codemirror/view'
import { normalizePath } from '@renderer/utils/samePath'
import type { MergeHandle } from '../codemirror/merge'
import type { CodeTab, DiffTab, EditorInstance } from '../types/code'
import type { ContextCard } from '@shared/contextCards'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { shownSpaceId, spaceSlots, type SlotKey } from '../composables/spaceScope'
import { useAppStore } from './app'
import { useSettingsStore } from './settings'
import { languageFromExt } from '../utils/languageFromExt'

// Editor instance registry — lives outside Pinia state to avoid Vue reactivity on DOM objects
const editorRefs = new Map<string, EditorView>()

// Diff editor instance registry — parallel map for merge views. A `MergeHandle`
// rather than an `EditorView` because a side-by-side diff owns two of them, and
// the accept/revert verbs span both.
const diffEditorRefs = new Map<string, MergeHandle>()

/**
 * CodeMirror verbs run against registered views. The store loads at boot, so it must not import
 * CodeMirror itself; `codemirror/storeVerbs` binds these when the editor bundle loads, before any
 * view can register.
 */
export interface EditorVerbs {
  /** Move the cursor to 1-based `line`/`column`, centre it, and focus the view. */
  reveal(view: EditorView, line: number, column: number): void
  /** Run a `codemirror/commandRegistry` entry against `view`. */
  run(view: EditorView, id: string): boolean
}

let editorVerbs: EditorVerbs | null = null

export function bindEditorVerbs(verbs: EditorVerbs): void {
  editorVerbs = verbs
}

function revealPosition(view: EditorView, line: number, column: number): void {
  editorVerbs?.reveal(view, line, column)
}

// Save function registry — each CodeTab registers its save callback so the menu can trigger saves
const saveFnRefs = new Map<string, () => Promise<void>>()

export const PRIMARY_EDITOR_INSTANCE_ID = 'editor'

/** Max files remembered in the per-project "recently opened" list. */
const MAX_RECENTS = 20

function generateId(): string {
  return crypto.randomUUID()
}

function getTitle(filepath: string): string {
  const segments = filepath.split(/[/\\]/).filter(Boolean)
  return segments.pop() ?? filepath
}

export const useCodeStore = defineStore('code', () => {
  // Instance ids are unique only within a space, since each has the fixed
  // `PRIMARY_EDITOR_INSTANCE_ID`; tab ids are unique across spaces and key the editor and save
  // registries. The refs below are the shown space's. A hidden space's tabs keep `content`,
  // unsaved edits included.
  const slots = spaceSlots(() => ({
    instances: [] as EditorInstance[],
    activeInstanceId: PRIMARY_EDITOR_INSTANCE_ID as string,
    recents: [] as string[]
  }))
  const instances = slots.field('instances')
  const activeInstanceId = slots.field('activeInstanceId')

  // Absolute paths, newest first. Drives the editor's empty state, the only reader: a closed tab
  // leaves no other trace, and this list is what answers "what was I last in".

  const recents = slots.field('recents')

  function recentsKey(): string | null {
    const path = useAppStore().currentProject?.path
    return path ? `kleron-editor-recents:${path}` : null
  }

  function loadRecents(): void {
    const key = recentsKey()
    if (!key) {
      recents.value = []
      return
    }
    try {
      const raw = localStorage.getItem(key)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      recents.value = Array.isArray(parsed) ? parsed.filter((p) => typeof p === 'string') : []
    } catch {
      // Corrupt or hand-edited localStorage value: start the recents list fresh.
      recents.value = []
    }
  }

  function persistRecents(): void {
    const key = recentsKey()
    if (key) localStorage.setItem(key, JSON.stringify(recents.value))
  }

  function recordVisit(filepath: string): void {
    if (!filepath) return
    recents.value = [filepath, ...recents.value.filter((p) => p !== filepath)].slice(0, MAX_RECENTS)
    persistRecents()
  }

  /** Drop a path from the list — used when opening it turns out to fail. */
  function forgetRecent(filepath: string): void {
    recents.value = recents.value.filter((p) => p !== filepath)
    persistRecents()
  }

  function getInstance(id: string): EditorInstance | undefined {
    return instances.value.find((i) => i.id === id)
  }

  function ensureInstance(id: string): EditorInstance {
    let inst = getInstance(id)
    if (!inst) {
      instances.value.push({
        id,
        tabs: [],
        diffTabs: [],
        activeTabId: null,
        activeTabKind: 'editor'
      })
      inst = getInstance(id)!
    }
    return inst
  }

  function removeInstance(id: string): void {
    const inst = getInstance(id)
    if (!inst) return
    for (const tab of inst.tabs) {
      editorRefs.delete(tab.id)
      saveFnRefs.delete(tab.id)
    }
    for (const tab of inst.diffTabs) {
      diffEditorRefs.delete(tab.id)
    }
    instances.value = instances.value.filter((i) => i.id !== id)
    if (activeInstanceId.value === id) {
      activeInstanceId.value = PRIMARY_EDITOR_INSTANCE_ID
    }
  }

  function findInstanceOfTab(tabId: string): EditorInstance | undefined {
    return instances.value.find(
      (i) => i.tabs.some((t) => t.id === tabId) || i.diffTabs.some((t) => t.id === tabId)
    )
  }

  function findTabAcrossInstances(
    filepath: string
  ): { instance: EditorInstance; tab: CodeTab } | null {
    for (const inst of instances.value) {
      const tab = inst.tabs.find((t) => t.filepath === filepath)
      if (tab) return { instance: inst, tab }
    }
    return null
  }

  function setActiveInstance(id: string): void {
    activeInstanceId.value = id
  }

  function resolveInstance(instanceId?: string): EditorInstance {
    return ensureInstance(instanceId ?? activeInstanceId.value)
  }

  const tabs = computed<CodeTab[]>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.tabs : []
  })

  const diffTabs = computed<DiffTab[]>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.diffTabs : []
  })

  const activeTabId = computed<string | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.activeTabId : null
  })

  const activeTabKind = computed<'editor' | 'diff'>(() => {
    const inst = getInstance(activeInstanceId.value)
    return inst ? inst.activeTabKind : 'editor'
  })

  const activeTab = computed<CodeTab | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return null
    return inst.tabs.find((t) => t.id === inst.activeTabId) ?? null
  })

  const activeDiffTab = computed<DiffTab | null>(() => {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'diff') return null
    return inst.diffTabs.find((t) => t.id === inst.activeTabId) ?? null
  })

  function getTab(id: string): CodeTab | null {
    for (const inst of instances.value) {
      const tab = inst.tabs.find((t) => t.id === id)
      if (tab) return tab
    }
    return null
  }

  function getDiffTab(id: string): DiffTab | null {
    for (const inst of instances.value) {
      const tab = inst.diffTabs.find((t) => t.id === id)
      if (tab) return tab
    }
    return null
  }

  function openFile(
    filepath: string,
    content: string,
    language: string,
    options?: {
      preview?: boolean
      reveal?: { line: number; column: number }
      instanceId?: string
      /**
       * Put the caret in the editor once it mounts. Off by default so passive
       * opens (an agent surfacing a file, a diff landing in the background)
       * do not yank focus out from under the user.
       */
      focus?: boolean
    }
  ): string {
    const preview = options?.preview ?? false
    const reveal = options?.reveal ?? null
    // A reveal focuses the view on its own, so asking for both is redundant.
    const focus = (options?.focus ?? false) && !reveal

    // Recorded before the dedup branch below — re-opening a file that is already
    // in a tab is still a visit, and should float it back to the top.
    recordVisit(filepath)

    // A file under review has no editor tab — its diff stands in for one, and
    // opening a second editor beside it would bring back the stale copy.
    const review = findReviewDiff(filepath)
    if (review) {
      activeInstanceId.value = review.instance.id
      review.instance.activeTabId = review.tab.id
      review.instance.activeTabKind = 'diff'
      return review.tab.id
    }

    const existing = findTabAcrossInstances(filepath)
    if (existing) {
      if (!existing.tab.preview) {
        activeInstanceId.value = existing.instance.id
        existing.instance.activeTabId = existing.tab.id
        existing.instance.activeTabKind = 'editor'
        if (reveal) revealIn(existing.tab.id, reveal.line, reveal.column)
        if (focus) focusIn(existing.tab.id)
        return existing.tab.id
      }
      if (!preview) existing.tab.preview = false
      activeInstanceId.value = existing.instance.id
      existing.instance.activeTabId = existing.tab.id
      existing.instance.activeTabKind = 'editor'
      if (reveal) revealIn(existing.tab.id, reveal.line, reveal.column)
      if (focus) focusIn(existing.tab.id)
      return existing.tab.id
    }

    const inst = resolveInstance(options?.instanceId)

    if (preview) {
      const idx = inst.tabs.findIndex((t) => t.preview)
      if (idx !== -1) {
        const id = generateId()
        const tab: CodeTab = {
          id,
          filepath,
          title: getTitle(filepath),
          language,
          content,
          savedContent: content,
          isDirty: false,
          preview: true,
          pendingReveal: reveal,
          pendingFocus: focus
        }
        inst.tabs.splice(idx, 1, tab)
        inst.activeTabId = id
        inst.activeTabKind = 'editor'
        return id
      }
    }

    const title = getTitle(filepath)
    const id = generateId()

    const tab: CodeTab = {
      id,
      filepath,
      title,
      language,
      content,
      savedContent: content,
      isDirty: false,
      preview,
      pendingReveal: reveal,
      pendingFocus: focus
    }

    inst.tabs.push(tab)
    inst.activeTabId = id
    inst.activeTabKind = 'editor'
    return id
  }

  function revealIn(tabId: string, line: number, column: number): void {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const view = editorRefs.get(tabId)
    if (view) {
      revealPosition(view, line, column)
      tab.pendingReveal = null
    } else {
      tab.pendingReveal = { line, column }
    }
  }

  function consumePendingReveal(tabId: string): void {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
    if (!tab || !tab.pendingReveal) return
    const view = editorRefs.get(tabId)
    if (!view) return
    const { line, column } = tab.pendingReveal
    tab.pendingReveal = null
    // A frame late: the view was created this tick and has not measured its
    // line heights yet, so scrolling now would centre on stale geometry.
    requestAnimationFrame(() => {
      const v = editorRefs.get(tabId)
      if (!v) return
      v.requestMeasure()
      revealPosition(v, line, column)
    })
  }

  /**
   * Focus the tab's view, or arm `pendingFocus` when it has not mounted yet —
   * the same open/mount race `revealIn` handles.
   */
  function focusIn(tabId: string): void {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const view = editorRefs.get(tabId)
    if (!view) {
      tab.pendingFocus = true
      return
    }
    tab.pendingFocus = false
    focusOnNextFrame(tabId)
  }

  function consumePendingFocus(tabId: string): void {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
    if (!tab?.pendingFocus) return
    tab.pendingFocus = false
    focusOnNextFrame(tabId)
  }

  /**
   * A frame late, deliberately. Callers come from overlays such as the command palette, which
   * restore focus to the previous element when they close. Focusing synchronously loses that race
   * and drops the caret back in the chat composer.
   */
  function focusOnNextFrame(tabId: string): void {
    requestAnimationFrame(() => {
      editorRefs.get(tabId)?.focus()
    })
  }

  function pinTab(tabId: string): void {
    const tab = getTab(tabId)
    if (!tab) return
    tab.preview = false
  }

  function closeTab(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    const idx = inst.tabs.findIndex((t) => t.id === id)
    if (idx === -1) return

    inst.tabs.splice(idx, 1)
    editorRefs.delete(id)
    saveFnRefs.delete(id)

    if (inst.activeTabId === id) {
      const next = inst.tabs[idx] ?? inst.tabs[idx - 1] ?? null
      if (next) {
        inst.activeTabId = next.id
        inst.activeTabKind = 'editor'
      } else {
        const lastDiff = inst.diffTabs[inst.diffTabs.length - 1] ?? null
        inst.activeTabId = lastDiff ? lastDiff.id : null
        inst.activeTabKind = lastDiff ? 'diff' : 'editor'
      }
    }
  }

  function setActive(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    if (inst.tabs.some((t) => t.id === id)) {
      inst.activeTabId = id
      inst.activeTabKind = 'editor'
      activeInstanceId.value = inst.id
    }
  }

  /**
   * A tab in any live space. A save can finish after its space is left, and Save all before a
   * Suspend or Close saves a hidden space's tabs.
   */
  function tabInAnySpace(id: string): CodeTab | null {
    for (const [, slot] of slots.each()) {
      for (const inst of slot.instances) {
        const tab = inst.tabs.find((t) => t.id === id)
        if (tab) return tab
      }
    }
    return null
  }

  function markDirty(id: string, content: string): void {
    const tab = tabInAnySpace(id)
    if (!tab) return
    tab.content = content
    tab.isDirty = content !== tab.savedContent
  }

  function markSaved(id: string, savedContent?: string): void {
    const tab = tabInAnySpace(id)
    if (!tab) return
    const nextSavedContent = savedContent ?? tab.content
    tab.savedContent = nextSavedContent
    tab.isDirty = tab.content !== nextSavedContent
  }

  /**
   * The live text for `filepath` when an open editor holds unsaved edits for it, or null when
   * every editor on that file is in step with disk. It is what a save would write a moment from
   * now.
   */
  function unsavedBufferFor(filepath: string): string | null {
    const target = normalizePath(filepath)
    for (const inst of instances.value) {
      for (const tab of inst.tabs) {
        if (tab.isDirty && normalizePath(tab.filepath) === target) return tab.content
      }
    }
    return null
  }

  /**
   * Adopts content another writer put on `filepath`, such as the diff apply action. Without it, a
   * clean editor tab keeps the pre-apply text and can save it back, undoing the review. A dirty
   * tab is left alone and reported, since overwriting it would lose its unsaved edits.
   */
  /** Replace a mounted CodeMirror view's full document while keeping undo, caret, and scroll. */
  function dispatchFullContent(tabId: string, content: string): void {
    const view = editorRefs.get(tabId)
    if (!view) return
    const { anchor, head } = view.state.selection.main
    const scroll = view.scrollSnapshot()
    // Its length, not the string's: a CRLF counts as one character in the document.
    const insert = view.state.toText(content)
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert },
      selection: {
        anchor: Math.min(anchor, insert.length),
        head: Math.min(head, insert.length)
      },
      effects: scroll,
      scrollIntoView: false
    })
  }

  function adoptExternalWrite(
    filepath: string,
    content: string
  ): { updated: number; conflicted: CodeTab[] } {
    // Paths reach the editor from git, chat and the explorer with different
    // separator conventions, so compare on the registry's canonical form
    // rather than raw equality.
    const target = normalizePath(filepath)
    let updated = 0
    const conflicted: CodeTab[] = []

    for (const inst of instances.value) {
      for (const tab of inst.tabs) {
        if (normalizePath(tab.filepath) !== target) continue

        if (tab.content === content) {
          // A dirty tab matching exactly means this write came from its own buffer (the diff was
          // seeded from it), so it is that tab's save, not a conflict with it.
          if (tab.isDirty) {
            tab.savedContent = content
            tab.isDirty = false
            updated += 1
          }
          continue
        }

        if (tab.isDirty) {
          conflicted.push(tab)
          continue
        }

        dispatchFullContent(tab.id, content)

        // After the dispatch, not before: the view's update listener runs
        // synchronously and calls `markDirty`, which would compare against the
        // old baseline and leave the tab looking dirty.
        tab.content = content
        tab.savedContent = content
        tab.isDirty = false
        updated += 1
      }
      // A review diff's baseline follows disk too, so the editor it restores
      // to knows what a save would change.
      for (const diff of inst.diffTabs) {
        if (diff.review && normalizePath(diff.filepath) === target) {
          diff.review.savedContent = content
        }
      }
    }

    return { updated, conflicted }
  }

  /**
   * Applies a programmatic edit (e.g. Replace in Files) to open dirty tabs on `filepath`, keeping
   * undo, caret and scroll. `isDirty` stays true so unsaved edits are never flushed to disk.
   * Returns true if any dirty tab was updated.
   */
  function applyBufferEdit(filepath: string, content: string): boolean {
    const target = normalizePath(filepath)
    let updated = false

    for (const inst of instances.value) {
      for (const tab of inst.tabs) {
        if (normalizePath(tab.filepath) !== target) continue
        if (!tab.isDirty) continue

        if (tab.content !== content) {
          dispatchFullContent(tab.id, content)
          tab.content = content
        }
        updated = true
      }
    }

    return updated
  }

  function findReviewDiff(filepath: string): { tab: DiffTab; instance: EditorInstance } | null {
    const target = normalizePath(filepath)
    for (const inst of instances.value) {
      const tab = inst.diffTabs.find((d) => d.review && normalizePath(d.filepath) === target)
      if (tab) return { tab, instance: inst }
    }
    return null
  }

  /**
   * Swap an editor tab for a review diff of `original` → `modified`, in the
   * same slot. The editor's buffer survives as `modified` when it is the
   * user's unsaved work; `closeDiffTab` swaps it back.
   */
  function reviewInPlace(
    tabId: string,
    original: string,
    modified: string,
    savedContent: string
  ): string | null {
    const inst = findInstanceOfTab(tabId)
    const tab = inst?.tabs.find((t) => t.id === tabId)
    if (!inst || !tab) return null
    const slot = inst.tabs.indexOf(tab)
    closeTab(tabId, inst.id)

    const id = generateId()
    inst.diffTabs.push({
      id,
      kind: 'diff',
      filepath: tab.filepath,
      title: tab.title,
      language: tab.language,
      original,
      modified,
      readOnly: false,
      applyPath: tab.filepath,
      modifiedFromBuffer: tab.isDirty,
      sideBySide: useSettingsStore().get('editor.diffLayout') === 'sideBySide',
      review: { savedContent, slot }
    })
    inst.activeTabId = id
    inst.activeTabKind = 'diff'
    return id
  }

  /** Point an open review diff at new text after another outside change. */
  function refreshReview(
    id: string,
    original: string,
    modified: string,
    savedContent: string
  ): void {
    const tab = getDiffTab(id)
    if (!tab?.review) return
    tab.original = original
    tab.modified = modified
    tab.review.savedContent = savedContent
  }

  function restoreFromReview(inst: EditorInstance, diff: DiffTab, wasActive: boolean): void {
    if (!diff.review) return
    const { savedContent, slot } = diff.review
    const id = generateId()
    inst.tabs.splice(Math.min(slot, inst.tabs.length), 0, {
      id,
      filepath: diff.filepath,
      title: diff.title,
      language: diff.language,
      content: diff.modified,
      savedContent,
      isDirty: diff.modified !== savedContent,
      preview: false
    })
    if (wasActive) {
      inst.activeTabId = id
      inst.activeTabKind = 'editor'
    }
  }

  function registerEditor(id: string, view: EditorView): void {
    editorRefs.set(id, view)
  }

  function unregisterEditor(id: string): void {
    editorRefs.delete(id)
  }

  function registerSaveFn(id: string, fn: () => Promise<void>): void {
    saveFnRefs.set(id, fn)
  }

  function unregisterSaveFn(id: string): void {
    saveFnRefs.delete(id)
  }

  async function saveActiveTab(): Promise<void> {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return
    const fn = saveFnRefs.get(inst.activeTabId)
    if (fn) await fn()
  }

  function instancesIn(scope: SlotKey | 'all'): EditorInstance[] {
    const inScope =
      scope === 'all' ? [...slots.each()].map(([, slot]) => slot) : [slots.peek(scope)]
    return inScope.flatMap((slot) => slot?.instances ?? [])
  }

  /** The dirty tabs of one space, or of every live space (`'all'`: quitting ends them all). */
  function dirtyTabsIn(scope: SlotKey | 'all'): CodeTab[] {
    return instancesIn(scope).flatMap((inst) => inst.tabs.filter((t) => t.isDirty))
  }

  /** Review diffs whose text is not on disk. The editor tab is gone, so nothing else holds it. */
  function unsavedReviewsIn(scope: SlotKey | 'all'): DiffTab[] {
    return instancesIn(scope).flatMap((inst) =>
      inst.diffTabs.filter((d) => d.review && d.modified !== d.review.savedContent)
    )
  }

  /**
   * Save the dirty tabs of the shown space, of another one, or of all of them.
   * A mounted tab saves through its editor; a hidden space's tab has no editor
   * mounted, so its kept `content` is written as is.
   */
  async function saveAllDirty(scope: SlotKey | 'all' = shownSpaceId.value): Promise<void> {
    await Promise.all(
      dirtyTabsIn(scope).map(async (tab) => {
        const fn = saveFnRefs.get(tab.id)
        if (fn) return fn()
        await window.api.fsWriteFile(tab.filepath, tab.content)
        tab.savedContent = tab.content
        tab.isDirty = false
      })
    )
  }

  /** Apart from `saveAllDirty`, so the Save All command never writes over a change under review. */
  async function saveUnsavedReviews(scope: SlotKey | 'all'): Promise<void> {
    await Promise.all(
      unsavedReviewsIn(scope).map(async (diff) => {
        const { filepath, modified } = diff
        await window.api.fsWriteFile(filepath, modified)
        if (diff.review) diff.review.savedContent = modified
      })
    )
  }

  function openDiff(
    filepath: string,
    original: string,
    modified: string,
    options?: {
      readOnly?: boolean
      instanceId?: string
      /** Explicit write target; `null` for buffer-only diffs. Defaults to `filepath`. */
      applyPath?: string | null
      /**
       * Set only by callers that read the file, since `modified` came off the working tree and an
       * editor with unsaved edits for the same file holds a newer copy. An agent-proposed diff
       * must never be substituted: its modified side is a proposal, not a picture of the file.
       */
      modifiedFromDisk?: boolean
    }
  ): string {
    const readOnly = options?.readOnly ?? true
    const applyPath = options && 'applyPath' in options ? (options.applyPath ?? null) : filepath
    const inst = resolveInstance(options?.instanceId)

    // Reviewing HEAD against a stale working-tree copy is worse than useless: the chunks are
    // wrong, and applying writes that stale text back, discarding unsaved edits without ever
    // showing them.
    const buffer = options?.modifiedFromDisk ? unsavedBufferFor(filepath) : null
    const effectiveModified = buffer ?? modified
    const modifiedFromBuffer = buffer !== null

    // A review tab holds the only copy of its unsaved text, so it is never reused.
    const existing = inst.diffTabs.find((t) => t.filepath === filepath && !t.review)
    if (existing) {
      existing.original = original
      existing.modified = effectiveModified
      existing.readOnly = readOnly
      existing.applyPath = applyPath
      existing.modifiedFromBuffer = modifiedFromBuffer
      inst.activeTabId = existing.id
      inst.activeTabKind = 'diff'
      return existing.id
    }

    const id = generateId()
    const tab: DiffTab = {
      id,
      kind: 'diff',
      filepath,
      title: getTitle(filepath),
      language: languageFromExt(filepath),
      original,
      modified: effectiveModified,
      readOnly,
      applyPath,
      modifiedFromBuffer,
      sideBySide: useSettingsStore().get('editor.diffLayout') === 'sideBySide'
    }
    inst.diffTabs.push(tab)
    inst.activeTabId = id
    inst.activeTabKind = 'diff'
    return id
  }

  /**
   * One-way, like `markDirty`: while the tab is open the merge view's document is the source of
   * truth. `DiffTab` only pushes store values back into the view when they change at the store,
   * such as an agent refreshing the diff.
   */
  function updateDiffModified(id: string, modified: string): void {
    const inst = findInstanceOfTab(id)
    const tab = inst?.diffTabs.find((t) => t.id === id)
    if (tab) tab.modified = modified
  }

  /** Persist the per-tab unified/side-by-side choice. */
  function setDiffLayout(id: string, sideBySide: boolean): void {
    const inst = findInstanceOfTab(id)
    const tab = inst?.diffTabs.find((t) => t.id === id)
    if (tab) tab.sideBySide = sideBySide
  }

  function closeDiffTab(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    const idx = inst.diffTabs.findIndex((t) => t.id === id)
    if (idx === -1) return
    const [closed] = inst.diffTabs.splice(idx, 1)
    diffEditorRefs.delete(id)

    if (closed.review) {
      restoreFromReview(inst, closed, inst.activeTabId === id)
      return
    }

    if (inst.activeTabId === id) {
      const nextDiff = inst.diffTabs[idx] ?? inst.diffTabs[idx - 1]
      if (nextDiff) {
        inst.activeTabId = nextDiff.id
        inst.activeTabKind = 'diff'
      } else {
        const lastEditor = inst.tabs[inst.tabs.length - 1] ?? null
        inst.activeTabId = lastEditor ? lastEditor.id : null
        inst.activeTabKind = 'editor'
      }
    }
  }

  function setActiveDiff(id: string, instanceId?: string): void {
    const inst = instanceId ? getInstance(instanceId) : findInstanceOfTab(id)
    if (!inst) return
    if (inst.diffTabs.some((t) => t.id === id)) {
      inst.activeTabId = id
      inst.activeTabKind = 'diff'
      activeInstanceId.value = inst.id
    }
  }

  function registerDiffEditor(id: string, handle: MergeHandle): void {
    diffEditorRefs.set(id, handle)
  }

  function unregisterDiffEditor(id: string): void {
    diffEditorRefs.delete(id)
  }

  function getDiffHandle(id: string): MergeHandle | null {
    return diffEditorRefs.get(id) ?? null
  }

  /** The modified pane of the active diff tab, or null when a code tab is active. */
  function getActiveDiffView(): EditorView | null {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'diff') return null
    return diffEditorRefs.get(inst.activeTabId)?.view ?? null
  }

  function getActiveEditorInstance(): EditorView | null {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return null
    return editorRefs.get(inst.activeTabId) ?? null
  }

  /**
   * Runs a `codemirror/commandRegistry` command against the focused view, for menus, the palette
   * and app shortcuts; in-editor keys use the generated keymap. Focuses the view first, since
   * opening the palette or a menu steals focus. Returns false when no editor is focused or the
   * command declines.
   */
  function runEditorCommand(id: string): boolean {
    // A diff's modified pane is a real editor and carries the same keymap, so
    // find, go-to-line and the chunk commands all dispatch into it too.
    const view = getActiveEditorInstance() ?? getActiveDiffView()
    if (!view) return false
    view.focus()
    return editorVerbs?.run(view, id) ?? false
  }

  function activeEditorHasFocus(): boolean {
    return (getActiveEditorInstance() ?? getActiveDiffView())?.hasFocus ?? false
  }

  function getActiveSelectionCard(): ContextCard | null {
    const inst = getInstance(activeInstanceId.value)
    if (!inst || !inst.activeTabId || inst.activeTabKind !== 'editor') return null
    const tab = inst.tabs.find((t) => t.id === inst.activeTabId)
    if (!tab) return null
    const view = editorRefs.get(inst.activeTabId)
    if (!view) return null
    const range = view.state.selection.main
    if (range.empty) return null
    const text = view.state.sliceDoc(range.from, range.to)
    if (!text) return null
    const startLine = view.state.doc.lineAt(range.from).number
    const endLine = view.state.doc.lineAt(range.to).number
    const fileName = tab.filepath.split(/[/\\]/).pop() ?? tab.filepath
    return {
      id: crypto.randomUUID(),
      type: 'code-selection',
      title: `${fileName}:${startLine}–${endLine}`,
      summary: text.slice(0, 100),
      content: text,
      preview: text.slice(0, 300),
      source: {
        panelId: inst.id,
        metadata: {
          filePath: tab.filepath,
          startLine,
          endLine,
          language: tab.language
        }
      },
      pinned: true,
      createdAt: Date.now()
    }
  }

  function moveTabToInstance(tabId: string, toInstanceId: string): void {
    const fromInst = findInstanceOfTab(tabId)
    if (!fromInst) return
    const toInst = ensureInstance(toInstanceId)
    if (fromInst.id === toInst.id) return

    const tabIdx = fromInst.tabs.findIndex((t) => t.id === tabId)
    if (tabIdx !== -1) {
      const [tab] = fromInst.tabs.splice(tabIdx, 1)
      toInst.tabs.push(tab)
      if (fromInst.activeTabId === tabId) {
        const next = fromInst.tabs[tabIdx] ?? fromInst.tabs[tabIdx - 1] ?? null
        if (next) {
          fromInst.activeTabId = next.id
          fromInst.activeTabKind = 'editor'
        } else {
          const lastDiff = fromInst.diffTabs[fromInst.diffTabs.length - 1] ?? null
          fromInst.activeTabId = lastDiff ? lastDiff.id : null
          fromInst.activeTabKind = lastDiff ? 'diff' : 'editor'
        }
      }
      toInst.activeTabId = tab.id
      toInst.activeTabKind = 'editor'
      return
    }

    const diffIdx = fromInst.diffTabs.findIndex((t) => t.id === tabId)
    if (diffIdx !== -1) {
      const [tab] = fromInst.diffTabs.splice(diffIdx, 1)
      toInst.diffTabs.push(tab)
      if (fromInst.activeTabId === tabId) {
        const nextDiff = fromInst.diffTabs[diffIdx] ?? fromInst.diffTabs[diffIdx - 1]
        if (nextDiff) {
          fromInst.activeTabId = nextDiff.id
          fromInst.activeTabKind = 'diff'
        } else {
          const lastEditor = fromInst.tabs[fromInst.tabs.length - 1] ?? null
          fromInst.activeTabId = lastEditor ? lastEditor.id : null
          fromInst.activeTabKind = 'editor'
        }
      }
      toInst.activeTabId = tab.id
      toInst.activeTabKind = 'diff'
    }
  }

  /**
   * Drop a closed space's editors. Its recents are in-memory only here — the
   * persisted list is what the next open of the project reads back.
   */
  function clearSpace(spaceId: SlotKey): void {
    for (const inst of slots.peek(spaceId)?.instances ?? []) {
      for (const tab of inst.tabs) {
        editorRefs.delete(tab.id)
        saveFnRefs.delete(tab.id)
      }
      for (const tab of inst.diffTabs) diffEditorRefs.delete(tab.id)
    }
    slots.drop(spaceId)
  }

  function reloadRecents(): void {
    loadRecents()
  }

  // The store is often created after a project is already open (an editor panel
  // mounting from a restored layout), so seed from storage rather than waiting
  // for the next open event.
  loadRecents()

  return {
    instances,
    activeInstanceId,
    getInstance,
    ensureInstance,
    removeInstance,
    findInstanceOfTab,
    findTabAcrossInstances,
    setActiveInstance,
    moveTabToInstance,

    // Backward-compatible sugar (delegates to active instance)
    tabs,
    diffTabs,
    activeTabId,
    activeTabKind,
    activeTab,
    activeDiffTab,

    getTab,
    getDiffTab,
    openFile,
    revealIn,
    consumePendingReveal,
    focusIn,
    consumePendingFocus,
    pinTab,
    closeTab,
    setActive,
    markDirty,
    markSaved,
    adoptExternalWrite,
    applyBufferEdit,
    unsavedBufferFor,
    registerEditor,
    unregisterEditor,
    registerSaveFn,
    unregisterSaveFn,
    saveActiveTab,
    saveAllDirty,
    saveUnsavedReviews,
    openDiff,
    findReviewDiff,
    reviewInPlace,
    refreshReview,
    updateDiffModified,
    setDiffLayout,
    closeDiffTab,
    setActiveDiff,
    registerDiffEditor,
    unregisterDiffEditor,
    getDiffHandle,
    getActiveDiffView,
    getActiveEditorInstance,
    runEditorCommand,
    activeEditorHasFocus,
    getActiveSelectionCard,

    recents,
    forgetRecent,
    reloadRecents,

    dirtyTabsIn,
    unsavedReviewsIn,
    clearSpace
  }
})

// A switch keeps every space's editors; a space's close drops its own. A space opens shown, so its
// recents load from the shown project's key.
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceClose((spaceId) => {
  useCodeStore().clearSpace(spaceId)
})
lifecycle.onSpaceOpen(() => {
  useCodeStore().reloadRecents()
})
