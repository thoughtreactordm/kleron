<template>
  <div class="relative size-full">
    <div
      ref="containerRef"
      class="size-full"
    />

    <!-- Find/replace and go-to-line chrome, in place of CodeMirror's own panels -->
    <EditorFindWidget
      ref="findWidgetRef"
      :get-view="getView"
    />
    <EditorGotoLineWidget
      ref="gotoLineRef"
      :get-view="getView"
    />
    <EditorQuickPickWidget
      ref="quickPickRef"
      :focus-editor="focusEditor"
    />

    <!-- Language-server state, but only when it is not "working" -->
    <div class="pointer-events-none absolute right-3 bottom-2 z-10 flex justify-end">
      <div class="pointer-events-auto"><EditorLspStatus :language-id="languageId" /></div>
    </div>

    <!-- Selection actions — follow the end of the selection, as they always have -->
    <div
      v-if="overlayStyle"
      class="absolute z-10 flex items-center gap-px"
      :style="overlayStyle"
    >
      <UTooltip text="Drag selection to chat as context">
        <div
          class="flex size-5 cursor-grab items-center justify-center rounded-l bg-primary text-xs leading-none text-inverted opacity-85 transition-opacity select-none hover:opacity-100 active:cursor-grabbing"
          draggable="true"
          @dragstart="onDragStart"
        >
          <span class="pointer-events-none">⠿</span>
        </div>
      </UTooltip>

      <UTooltip text="Pin selection to chat">
        <button
          type="button"
          class="flex size-5 cursor-pointer items-center justify-center bg-primary text-inverted opacity-85 transition-opacity hover:opacity-100"
          :class="hand.available.value ? '' : 'rounded-r'"
          @mousedown.prevent
          @click="pinSelectionToChat"
        >
          <UIcon
            name="i-lucide-pin"
            class="pointer-events-none size-3"
          />
        </button>
      </UTooltip>

      <UTooltip
        v-if="hand.available.value"
        :text="`Hand selection to ${familiar.name}…`"
      >
        <UButton
          icon="i-lucide-cat"
          color="primary"
          size="xs"
          square
          :aria-label="`Hand selection to ${familiar.name}`"
          class="size-5 justify-center rounded-none rounded-r p-0 opacity-85 hover:opacity-100"
          :ui="{ leadingIcon: 'size-3' }"
          @mousedown.prevent
          @click="handSelection"
        />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Prec, Text } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { CodeTab } from '@renderer/types/code'
import type { ContextCard } from '@shared/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import { useSettingsStore, settingsFilePath } from '@renderer/stores/settings'
import {
  createEditor,
  editorOverlay,
  formatDocumentHandler,
  headlessSearch,
  lspLanguageIdFromPath,
  notifyDocumentSaved,
  recallCursor,
  rememberCursor,
  type EditorHandle,
  type LanguageId
} from '@renderer/codemirror'
import { formatCode } from '@renderer/formatting'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import EditorFindWidget from './EditorFindWidget.vue'
import EditorGotoLineWidget from './EditorGotoLineWidget.vue'
import EditorLspStatus from './EditorLspStatus.vue'
import EditorQuickPickWidget from './EditorQuickPickWidget.vue'

const props = defineProps<{
  tab: CodeTab
}>()

/**
 * The *LSP* language id for this file — the id the client attaches under and
 * that `statusFor` is keyed by, resolved exactly as `createEditor` does. This is
 * deliberately `lspLanguageIdFromPath`, not the highlighting `languageIdFromPath`:
 * an unknown extension like `.tcplsp` has no grammar (that id collapses to
 * `plaintext`) yet still has a language server, and the status pill must key off
 * the same id the server attached under or it can never match.
 */
const languageId = computed(() => lspLanguageIdFromPath(props.tab.filepath))

const codeStore = useCodeStore()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()
const familiar = useFamiliarStore()
const hand = useHandToFamiliar()

const toast = useToast()

const containerRef = ref<HTMLElement | null>(null)
const findWidgetRef = ref<InstanceType<typeof EditorFindWidget> | null>(null)
const gotoLineRef = ref<InstanceType<typeof EditorGotoLineWidget> | null>(null)
const quickPickRef = ref<InstanceType<typeof EditorQuickPickWidget> | null>(null)

/**
 * Handed to the overlay widgets so they can reach the view without holding a
 * reactive reference to it — see the `editorHandle` note below.
 */
function getView(): EditorView | null {
  return editorHandle?.view ?? null
}

function focusEditor(): void {
  editorHandle?.view.focus()
}

// Plain `let`, not a ref: the handle owns an EditorView, and a Vue proxy over a
// CodeMirror view is both pointless (nothing in the template reads it) and a
// hazard (deep reactivity over an editor's internal graph is what hung tab
// close under the previous engine). Nothing outside this component needs it either — the
// store gets the raw view via `registerEditor`.
let editorHandle: EditorHandle | null = null

let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let destroyed = false

// A single in-flight save promise per tab. Concurrent triggers (Ctrl+S while an
// autosave is mid-write) coalesce onto it instead of racing through boolean
// flags, which is what previously left the dirty flag wedged.
let saveInFlight: Promise<void> | null = null

// One format pass at a time — two in flight would race to apply results computed
// from different documents. A request that arrives mid-pass is queued instead of
// dropped, so the edit that triggered it still gets formatted; `queuedResave`
// carries whether any of the coalesced requests wanted the result written back.
let formatInFlight = false
let queuedResave: boolean | null = null

// Set while a format result is being dispatched, so the change listener does not
// treat the formatter's own edit as user typing and (re)arm the autosave timer.
let applyingFormat = false

/**
 * CodeMirror language id → the id Prettier/Biome key their parsers off.
 *
 * The store's `tab.language` cannot stand in for this: `languageFromExt` reports
 * `.vue` as `html` and `.tsx` as `typescript` — right for the formatter, wrong
 * for the grammar — so the two consumers need separate lookups. Ids absent from
 * this table are already what the formatter expects.
 */
const FORMATTER_LANGUAGES: Partial<Record<LanguageId, string>> = {
  tsx: 'typescript',
  jsx: 'javascript',
  sass: 'scss'
}

function formatterLanguage(): string {
  const id = editorHandle?.languageId ?? 'plaintext'
  return FORMATTER_LANGUAGES[id] ?? id
}

// ── Save ────────────────────────────────────────────────────────────────────

/**
 * Persist the tab to disk. The CodeMirror document — not the Pinia store — is
 * the source of truth; we read it at write time so whatever is on screen is
 * exactly what lands on disk. Concurrent calls coalesce onto a single in-flight
 * promise.
 */
function saveTab(): Promise<void> {
  if (saveInFlight) return saveInFlight
  saveInFlight = doSave().finally(() => {
    saveInFlight = null
  })
  return saveInFlight
}

/**
 * Write first, format second.
 *
 * The old save path awaited the formatter *before* touching disk, so Ctrl+S on
 * a large file left the dirty dot lit and the UI unresponsive for as long as
 * Prettier took. Here the bytes on screen hit disk immediately and the tab goes
 * clean; formatting runs detached and re-saves silently if it changed anything.
 * The user's feedback loop is one `fsWriteFile` regardless of file size.
 */
async function doSave(): Promise<void> {
  const handle = editorHandle
  if (!handle || !props.tab.isDirty) return

  const content = handle.getValue()
  if (!(await writeToDisk(content))) return
  codeStore.markSaved(props.tab.id, content)

  if (settingsStore.get('editor.formatOnSave')) {
    void runFormatPass(true)
  }
}

async function writeToDisk(content: string): Promise<boolean> {
  try {
    await (props.tab.filepath === settingsFilePath
      ? window.api.settingsWriteFile(content)
      : window.api.fsWriteFile(props.tab.filepath, content))
    // Servers that only run their real checker on save (rust-analyzer's
    // `checkOnSave`, a linter behind tsserver) publish nothing until they are
    // told the bytes actually landed.
    if (editorHandle) notifyDocumentSaved(editorHandle.view)
    return true
  } catch (err) {
    console.error('[CodeTab:save] write failed:', props.tab.filepath, err)
    return false
  }
}

/**
 * Format the buffer and apply the result as an ordinary (undoable) changeset.
 * `resave` writes the formatted text back silently — the save path sets it, the
 * format-on-paste path does not.
 *
 * If the user typed while the formatter was running, their text wins and the
 * result is dropped; re-applying it would silently revert those keystrokes.
 */
async function runFormatPass(resave: boolean): Promise<void> {
  if (!editorHandle) return
  if (formatInFlight) {
    queuedResave = (queuedResave ?? false) || resave
    return
  }

  formatInFlight = true
  try {
    const before = editorHandle.getValue()
    const formatted = await formatCode(before, formatterLanguage(), props.tab.filepath)
    if (destroyed || !editorHandle) return

    const view = editorHandle.view
    if (view.state.doc.toString() !== before) return
    if (formatted === before) return

    applyFormatted(view, formatted)

    if (resave) {
      const content = view.state.doc.toString()
      if (await writeToDisk(content)) codeStore.markSaved(props.tab.id, content)
    }
  } finally {
    formatInFlight = false
  }

  if (queuedResave !== null) {
    const next = queuedResave
    queuedResave = null
    await runFormatPass(next)
  }
}

/**
 * Replace the document with `formatted`, keeping the caret on the same
 * line/column and the viewport where it was. A whole-document changeset would
 * otherwise collapse the selection to the start and jump the scroller to the
 * top.
 *
 * The viewport is preserved with `view.scrollSnapshot()` rather than by poking
 * `scrollDOM.scrollTop` after dispatch. CM6 renders only the visible viewport
 * and estimates the rest; a whole-document replace momentarily shrinks
 * `scrollHeight` to the freshly-rendered top chunk, so a direct `scrollTop =`
 * assignment clamps silently to that shrunken max and the caret's target never
 * sticks. The snapshot effect is applied inside CM's own measure cycle, after
 * heights are re-estimated, so it is immune to that clamp.
 */
function applyFormatted(view: EditorView, formatted: string): void {
  const head = view.state.selection.main.head
  const line = view.state.doc.lineAt(head)
  const column = head - line.from
  const scroll = view.scrollSnapshot()

  const next = Text.of(formatted.split(/\r\n|\r|\n/))
  const target = next.line(Math.min(line.number, next.lines))
  const anchor = Math.min(target.from + column, target.to)

  applyingFormat = true
  try {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: formatted },
      selection: { anchor },
      effects: scroll,
      scrollIntoView: false
    })
  } finally {
    applyingFormat = false
  }
}

function scheduleAutoSave(): void {
  if (settingsStore.get('editor.autoSave') !== 'afterDelay') return
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    void saveTab()
  }, settingsStore.get('editor.autoSaveDelay'))
}

// ── Selection: drag handle + pin-to-chat ───────────────────────────────────

const overlayStyle = ref<{ top: string; left: string } | null>(null)

interface SelectionSnapshot {
  text: string
  startLine: number
  endLine: number
}

function currentSelection(): SelectionSnapshot | null {
  const view = editorHandle?.view
  if (!view) return null
  const range = view.state.selection.main
  if (range.empty) return null
  const text = view.state.sliceDoc(range.from, range.to)
  if (!text) return null
  return {
    text,
    startLine: view.state.doc.lineAt(range.from).number,
    endLine: view.state.doc.lineAt(range.to).number
  }
}

/**
 * Park the action cluster just past the end of the selection. `coordsAtPos`
 * gives viewport coordinates, so everything is rebased onto the container; a
 * selection scrolled out of the visible band hides the cluster entirely.
 */
function updateOverlay(): void {
  const view = editorHandle?.view
  const container = containerRef.value
  if (!view || !container) {
    overlayStyle.value = null
    return
  }

  const range = view.state.selection.main
  if (range.empty) {
    overlayStyle.value = null
    return
  }

  const coords = view.coordsAtPos(range.to)
  const box = container.getBoundingClientRect()
  if (!coords || coords.bottom < box.top || coords.top > box.bottom) {
    overlayStyle.value = null
    return
  }

  overlayStyle.value = {
    top: `${coords.top - box.top + 4}px`,
    left: `${coords.right - box.left + 8}px`
  }
}

function buildSelectionCard(sel: SelectionSnapshot, pinned: boolean): ContextCard {
  const filePath = props.tab.filepath
  const fileName = filePath.split(/[/\\]/).pop() ?? filePath
  return {
    id: crypto.randomUUID(),
    type: 'code-selection',
    title: `${fileName}:${sel.startLine}–${sel.endLine}`,
    summary: sel.text.slice(0, 100),
    content: sel.text,
    preview: sel.text.slice(0, 300),
    source: {
      panelId: 'editor',
      metadata: {
        filePath,
        startLine: sel.startLine,
        endLine: sel.endLine,
        language: props.tab.language
      }
    },
    pinned,
    createdAt: Date.now()
  }
}

function onDragStart(e: DragEvent): void {
  const sel = currentSelection()
  if (!sel || !e.dataTransfer) return

  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(buildSelectionCard(sel, false)))
  e.dataTransfer.setData('text/plain', sel.text)
}

function pinSelectionToChat(): void {
  const sel = currentSelection()
  if (!sel) return
  contextCardsStore.add(buildSelectionCard(sel, true))
}

function handSelection(): void {
  const sel = currentSelection()
  if (sel) void hand.handToFamiliar(buildSelectionCard(sel, true))
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

onMounted(() => {
  const container = containerRef.value
  if (!container) return

  // Where the caret was last time this file was open. A pending reveal (opened
  // at a specific line from git blame, a stack trace, the palette) is the
  // stronger intent and takes the slot instead.
  const remembered = props.tab.pendingReveal ? null : recallCursor(props.tab.filepath)

  const handle = createEditor({
    parent: container,
    path: props.tab.filepath,
    doc: props.tab.content,
    selection: remembered ?? undefined,
    // No `languageId`: the grammar is detected from the path. The store's
    // `tab.language` is the legacy editor's flavour of id and would mis-resolve `.vue` to
    // HTML and `.tsx` to plain TypeScript.
    extensions: [
      // CodeMirror's search state without CodeMirror's search panel — the query,
      // the commands and the match highlighting stay, the DOM is `EditorFindWidget`.
      headlessSearch,
      editorOverlay.of({
        openFind: (options) => findWidgetRef.value?.open(options),
        openGotoLine: () => gotoLineRef.value?.open(),
        openQuickPick: (request) => quickPickRef.value?.open(request),
        notify: (message) => toast.add({ title: message, icon: 'i-lucide-info', color: 'neutral' })
      }),
      // Satisfies the registry's `editor.formatDocument`, which owns the
      // keybinding and palette entry but not the formatting itself. Resaving
      // matches the format-on-save path: the buffer on disk stays the buffer on
      // screen. Views without this facet (diff panes) report the command as
      // unhandled.
      formatDocumentHandler.of(() => {
        void runFormatPass(true)
      }),
      // Above the default keymap so the app's save always wins.
      Prec.high(
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              void saveTab()
              return true
            }
          },
          {
            // Above `searchKeymap`'s own Escape, which would close the headless
            // panel (killing match highlighting) and leave the widget on screen.
            key: 'Escape',
            run: () => {
              if (quickPickRef.value?.isOpen) {
                quickPickRef.value.close()
                return true
              }
              if (gotoLineRef.value?.isOpen) {
                gotoLineRef.value.close()
                return true
              }
              if (!findWidgetRef.value?.isOpen) return false
              findWidgetRef.value.close()
              return true
            }
          }
        ])
      ),
      EditorView.updateListener.of((update) => {
        if (update.selectionSet || update.docChanged || update.geometryChanged) updateOverlay()
        // The match count and the "N of M" index both move when the document or
        // the selection does, and neither is derivable from the widget's state.
        if (update.selectionSet || update.docChanged) findWidgetRef.value?.refresh()
        // Recorded as it moves rather than on teardown: a preview tab is replaced
        // outright, and `onUnmounted` runs after the store has already swapped the
        // tab out from under this component.
        if (update.selectionSet) {
          const { anchor, head } = update.state.selection.main
          rememberCursor(props.tab.filepath, { anchor, head })
        }
      }),
      EditorView.domEventHandlers({
        blur: () => {
          if (settingsStore.get('editor.autoSave') === 'onFocusChange') void saveTab()
          return false
        },
        paste: () => {
          // The pasted text is not in the document yet — format on the next tick.
          if (settingsStore.get('editor.formatOnPaste')) {
            setTimeout(() => void runFormatPass(false), 0)
          }
          return false
        }
      })
    ],
    // The document is authoritative; edits mirror into the store one-way so the
    // rest of the app (tab dirty dot, close-confirm, selection cards) stays in
    // sync. No value is ever pushed back into the view, so there is no loop.
    onChange: (doc) => {
      codeStore.markDirty(props.tab.id, doc.toString())
      if (props.tab.preview) codeStore.pinTab(props.tab.id)
      if (!applyingFormat) scheduleAutoSave()
    }
  })

  editorHandle = handle

  codeStore.registerEditor(props.tab.id, handle.view)
  codeStore.registerSaveFn(props.tab.id, saveTab)
  codeStore.consumePendingReveal(props.tab.id)
  codeStore.consumePendingFocus(props.tab.id)

  // The caret is already in the restored state, but the view was created this
  // tick and has not measured its line heights, so it renders at the top with
  // the cursor somewhere off screen. A frame late, the geometry is real.
  if (remembered) {
    requestAnimationFrame(() => {
      if (destroyed) return
      handle.view.requestMeasure()
      handle.view.dispatch({
        effects: EditorView.scrollIntoView(handle.view.state.selection.main.head, { y: 'center' })
      })
    })
  }

  // Scrolling produces no CodeMirror update, so the overlay needs the raw event.
  handle.view.scrollDOM.addEventListener('scroll', updateOverlay, { passive: true })
})

onUnmounted(() => {
  destroyed = true
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  codeStore.unregisterEditor(props.tab.id)
  codeStore.unregisterSaveFn(props.tab.id)
  // `destroy()` tears down the view, its settings watchers, the resize observer
  // and the registry hold in one call — the document itself survives until the
  // last holder releases it.
  editorHandle?.view.scrollDOM.removeEventListener('scroll', updateOverlay)
  editorHandle?.destroy()
  editorHandle = null
})
</script>
