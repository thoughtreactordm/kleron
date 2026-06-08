<template>
  <div class="code-tab-container">
    <div
      ref="containerRef"
      class="code-tab-editor"
    />

    <!-- Drag-to-chat handle — appears when text is selected -->
    <UTooltip
      v-if="dragHandleVisible"
      text="Drag selection to chat as context"
    >
      <div
        class="code-drag-handle"
        :style="dragHandleStyle"
        draggable="true"
        @dragstart="onDragStart"
      >
        <span class="code-drag-handle__icon">⠿</span>
      </div>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import * as monaco from 'monaco-editor'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { CodeTab } from '@renderer/types/code'
import type { ContextCard } from '@shared/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useSettingsStore, settingsFilePath } from '@renderer/stores/settings'
import { formatEditorContent, formatCode } from '@renderer/monaco/formatterCoordinator'
import { acquireModel, releaseModel } from '@renderer/monaco/modelRegistry'
import { installEditorOpener } from '@renderer/monaco/editorNavigation'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'

const props = defineProps<{
  tab: CodeTab
}>()

const codeStore = useCodeStore()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()

const containerRef = ref<HTMLElement | null>(null)
// shallowRef, NOT ref: a Monaco editor must never be deeply reactive. A plain
// ref() wraps the editor's entire internal object graph in Vue proxies, and
// editor.dispose() (on tab close) then walks/mutates that graph through thousands
// of proxies — which hung the app permanently on close. shallowRef keeps the
// editor instance raw while still tracking the .value assignment.
const editorRef = shallowRef<monaco.editor.IStandaloneCodeEditor | null>(null)
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null

// A single in-flight save promise per tab. Concurrent triggers (Ctrl+S while an
// autosave is mid-write) coalesce onto it instead of racing through boolean
// flags, which is what previously left the dirty flag wedged.
let saveInFlight: Promise<void> | null = null

// ── Drag handle state ──────────────────────────────────────────────────────

const dragHandleVisible = ref(false)
const dragHandleStyle = ref<{ top: string; left: string }>({ top: '0px', left: '0px' })

let selectionSnapshot: monaco.Selection | null = null

function updateDragHandle(editor: monaco.editor.IStandaloneCodeEditor): void {
  const selection = editor.getSelection()
  if (!selection || selection.isEmpty()) {
    dragHandleVisible.value = false
    selectionSnapshot = null
    return
  }

  selectionSnapshot = selection

  const endPos = { lineNumber: selection.endLineNumber, column: selection.endColumn }
  const pixelPos = editor.getScrolledVisiblePosition(endPos)

  if (!pixelPos) {
    dragHandleVisible.value = false
    return
  }

  dragHandleStyle.value = {
    top: `${pixelPos.top + 4}px`,
    left: `${pixelPos.left + 8}px`
  }
  dragHandleVisible.value = true
}

function onDragStart(e: DragEvent): void {
  const editor = editorRef.value
  if (!editor || !selectionSnapshot || selectionSnapshot.isEmpty()) return

  const model = editor.getModel()
  const selectedText = model?.getValueInRange(selectionSnapshot) ?? ''
  if (!selectedText) return

  const filePath = props.tab.filepath
  const fileName = filePath.split(/[/\\]/).pop() ?? filePath
  const startLine = selectionSnapshot.startLineNumber
  const endLine = selectionSnapshot.endLineNumber
  const title = `${fileName}:${startLine}–${endLine}`

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'code-selection',
    title,
    summary: selectedText.slice(0, 100),
    content: selectedText,
    preview: selectedText.slice(0, 300),
    source: {
      panelId: 'editor',
      metadata: { filePath, startLine, endLine, language: props.tab.language }
    },
    pinned: false,
    createdAt: Date.now()
  }

  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'copy'
    e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
    e.dataTransfer.setData('text/plain', selectedText)
  }
}

// Capture a safe initial theme for editor creation only.  Runtime theme
// changes are handled globally by useThemeSync (monaco.editor.setTheme).
const BUILTIN = new Set(['vs', 'vs-dark', 'hc-black'])
const initialEditorTheme = settingsStore.get('editor.theme')
const initialTheme = settingsStore.get('appearance.editorMatchUI')
  ? 'match-ui'
  : BUILTIN.has(initialEditorTheme)
    ? initialEditorTheme
    : 'vs-dark'

const monacoOptions = computed<monaco.editor.IStandaloneEditorConstructionOptions>(() => ({
  automaticLayout: true,

  // Font
  fontSize: settingsStore.get('editor.fontSize'),
  fontFamily: settingsStore.get('editor.fontFamily'),
  fontLigatures: settingsStore.get('editor.fontLigatures'),

  lineHeight: settingsStore.get('editor.lineHeight'),

  // Display
  minimap: { enabled: settingsStore.get('editor.minimap') },
  wordWrap: settingsStore.get('editor.wordWrap'),
  lineNumbers: settingsStore.get('editor.lineNumbers'),
  renderWhitespace: settingsStore.get('editor.renderWhitespace'),
  renderLineHighlight: settingsStore.get('editor.renderLineHighlight'),
  smoothScrolling: settingsStore.get('editor.smoothScrolling'),
  stickyScroll: { enabled: settingsStore.get('editor.stickyScroll') },
  scrollBeyondLastLine: settingsStore.get('editor.scrollBeyondLastLine'),
  mouseWheelZoom: settingsStore.get('editor.mouseWheelZoom'),
  padding: {
    top: settingsStore.get('editor.padding.top'),
    bottom: settingsStore.get('editor.padding.bottom')
  },

  // Cursor
  cursorBlinking: settingsStore.get('editor.cursorBlinking'),
  cursorStyle: settingsStore.get('editor.cursorStyle'),

  // Behavior
  tabSize: settingsStore.get('editor.tabSize'),
  insertSpaces: settingsStore.get('editor.insertSpaces'),
  bracketPairColorization: { enabled: settingsStore.get('editor.bracketPairColorization') },
  guides: {
    indentation: settingsStore.get('editor.guides.indentation'),
    bracketPairs: settingsStore.get('editor.guides.bracketPairs')
  },
  folding: settingsStore.get('editor.folding'),
  linkedEditing: settingsStore.get('editor.linkedEditing'),
  formatOnType: settingsStore.get('editor.formatOnType'),
  autoClosingBrackets: settingsStore.get('editor.autoClosingBrackets'),
  autoClosingQuotes: settingsStore.get('editor.autoClosingQuotes'),
  matchBrackets: settingsStore.get('editor.matchBrackets'),

  // Suggestions & hover
  quickSuggestions: settingsStore.get('editor.quickSuggestions'),
  suggestOnTriggerCharacters: settingsStore.get('editor.suggestOnTriggerCharacters'),
  acceptSuggestionOnEnter: settingsStore.get('editor.acceptSuggestionOnEnter'),
  tabCompletion: settingsStore.get('editor.tabCompletion'),
  snippetSuggestions: settingsStore.get('editor.snippetSuggestions'),
  wordBasedSuggestions: settingsStore.get('editor.wordBasedSuggestions'),
  parameterHints: { enabled: settingsStore.get('editor.parameterHints') },
  hover: {
    enabled: settingsStore.get('editor.hover.enabled'),
    delay: settingsStore.get('editor.hover.delay')
  },
  inlayHints: { enabled: settingsStore.get('editor.inlayHints') }
}))

// ── Save ────────────────────────────────────────────────────────────────────

/**
 * Persist the tab's model to disk. The Monaco model — not the Pinia store — is
 * the source of truth; we read `model.getValue()` at write time so whatever is
 * on screen is exactly what lands on disk. Concurrent calls coalesce onto a
 * single in-flight promise.
 */
function saveTab(): Promise<void> {
  if (saveInFlight) return saveInFlight
  saveInFlight = doSave().finally(() => {
    saveInFlight = null
  })
  return saveInFlight
}

async function doSave(): Promise<void> {
  const editor = editorRef.value
  const model = editor?.getModel()
  if (!editor || !model) return

  const tab = props.tab
  if (!tab.isDirty) return

  if (settingsStore.get('editor.formatOnSave')) {
    await formatBeforeSave(editor, model)
  }

  const content = model.getValue()
  try {
    await (tab.filepath === settingsFilePath
      ? window.api.settingsWriteFile(content)
      : window.api.fsWriteFile(tab.filepath, content))
    codeStore.markSaved(tab.id, content)
  } catch (err) {
    console.error('[CodeTab:save] write failed:', tab.filepath, err)
  }
}

/**
 * Format the buffer in place before saving. Applied as an undoable editor edit
 * with the cursor/scroll position restored afterwards — no `setValue`, so the
 * undo stack and caret survive (the old format-on-save path stomped both).
 */
async function formatBeforeSave(
  editor: monaco.editor.IStandaloneCodeEditor,
  model: monaco.editor.ITextModel
): Promise<void> {
  const current = model.getValue()
  let formatted: string
  try {
    formatted = await formatCode(current, model.getLanguageId(), props.tab.filepath)
  } catch (err) {
    console.error('[CodeTab:save] format failed:', err)
    return
  }
  if (formatted === current) return

  const viewState = editor.saveViewState()
  editor.pushUndoStop()
  editor.executeEdits('format-on-save', [
    { range: model.getFullModelRange(), text: formatted, forceMoveMarkers: true }
  ])
  editor.pushUndoStop()
  if (viewState) editor.restoreViewState(viewState)
}

function scheduleAutoSave(): void {
  if (settingsStore.get('editor.autoSave') !== 'afterDelay') return
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null
    void saveTab()
  }, settingsStore.get('editor.autoSaveDelay'))
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

onMounted(() => {
  const container = containerRef.value
  if (!container) return

  const model = acquireModel(props.tab.filepath, props.tab.content, props.tab.language)
  const editor = monaco.editor.create(container, {
    ...monacoOptions.value,
    model,
    theme: initialTheme
  })
  editorRef.value = editor

  codeStore.registerEditor(props.tab.id, editor)
  codeStore.registerSaveFn(props.tab.id, saveTab)
  codeStore.consumePendingReveal(props.tab.id)
  installEditorOpener(editor)

  // Model is authoritative; mirror edits into the store one-way so the rest of
  // the app (tab dirty dot, close-confirm, selection cards) stays in sync. No
  // value is ever pushed back into the editor, so there is no feedback loop.
  model.onDidChangeContent(() => {
    codeStore.markDirty(props.tab.id, model.getValue())
    if (props.tab.preview) codeStore.pinTab(props.tab.id)
    scheduleAutoSave()
  })

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    void saveTab()
  })

  editor.addAction({
    id: 'kleron.pinToChat',
    label: 'Pin to Chat',
    contextMenuGroupId: '9_cutcopypaste',
    contextMenuOrder: 99,
    precondition: 'editorHasSelection',
    run: (ed) => {
      const selection = ed.getSelection()
      const m = ed.getModel()
      if (!selection || selection.isEmpty() || !m) return
      const selectedText = m.getValueInRange(selection)
      const filePath = props.tab.filepath
      const fileName = filePath.split(/[/\\]/).pop() ?? filePath
      const startLine = selection.startLineNumber
      const endLine = selection.endLineNumber
      const card: ContextCard = {
        id: crypto.randomUUID(),
        type: 'code-selection',
        title: `${fileName}:${startLine}–${endLine}`,
        summary: selectedText.slice(0, 100),
        content: selectedText,
        preview: selectedText.slice(0, 300),
        source: {
          panelId: 'editor',
          metadata: { filePath, startLine, endLine, language: props.tab.language }
        },
        pinned: true,
        createdAt: Date.now()
      }
      contextCardsStore.add(card)
    }
  })

  editor.onDidBlurEditorText(() => {
    if (settingsStore.get('editor.autoSave') === 'onFocusChange') {
      void saveTab()
    }
  })

  editor.onDidPaste(() => {
    if (settingsStore.get('editor.formatOnPaste')) {
      formatEditorContent(editor).catch(() => {})
    }
  })

  editor.onDidChangeCursorSelection(() => updateDragHandle(editor))
  editor.onDidScrollChange(() => updateDragHandle(editor))
})

// Push live settings changes (font, minimap, the rest) into the editor. The
// model is owned by the registry, so updateOptions never touches buffer state.
watch(monacoOptions, (opts) => editorRef.value?.updateOptions(opts), { deep: true })

onUnmounted(() => {
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  codeStore.unregisterEditor(props.tab.id)
  codeStore.unregisterSaveFn(props.tab.id)
  // Dispose the editor view but keep the model in the registry's hands; the
  // registry disposes it once the last reference is released.
  editorRef.value?.dispose()
  editorRef.value = null
  releaseModel(props.tab.filepath)
})
</script>

<style scoped>
.code-tab-container {
  position: relative;
  width: 100%;
  height: 100%;
}

.code-tab-editor {
  width: 100%;
  height: 100%;
}

.code-drag-handle {
  position: absolute;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 4px;
  background: var(--ui-primary);
  color: var(--ui-primary-foreground, #fff);
  font-size: 12px;
  cursor: grab;
  opacity: 0.85;
  user-select: none;
  pointer-events: all;
  transition: opacity 0.1s ease;
}

.code-drag-handle:hover {
  opacity: 1;
}

.code-drag-handle:active {
  cursor: grabbing;
}

.code-drag-handle__icon {
  line-height: 1;
  pointer-events: none;
}
</style>
