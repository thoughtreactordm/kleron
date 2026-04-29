<template>
  <div class="code-tab-container">
    <VueMonacoEditor
      style="height: 100%"
      :language="tab.language"
      :value="tab.content"
      :theme="initialTheme"
      :options="monacoOptions"
      @change="onContentChange"
      @mount="onEditorMount"
    />

    <!-- Drag-to-chat handle — appears when text is selected -->
    <div
      v-if="dragHandleVisible"
      class="code-drag-handle"
      :style="dragHandleStyle"
      draggable="true"
      title="Drag selection to chat as context"
      @dragstart="onDragStart"
    >
      <span class="code-drag-handle__icon">⠿</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { VueMonacoEditor } from '@guolao/vue-monaco-editor'
import * as monaco from 'monaco-editor'
import { computed, nextTick, onUnmounted, ref } from 'vue'
import type { CodeTab } from '@renderer/types/code'
import type { ContextCard } from '@shared/contextCards'
import { useCodeStore } from '@renderer/stores/code'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useSettingsStore, settingsFilePath } from '@renderer/stores/settings'
import { formatEditorContent, formatCode } from '@renderer/monaco/formatterCoordinator'
import { syncExtraLib, removeExtraLib } from '@renderer/monaco/tsConfig'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'

const props = defineProps<{
  tab: CodeTab
}>()

const codeStore = useCodeStore()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()

const editorRef = ref<monaco.editor.IStandaloneCodeEditor | null>(null)
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null
let isFormatting = false
let isSaving = false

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

  // Display
  minimap: { enabled: settingsStore.get('editor.minimap') },
  wordWrap: settingsStore.get('editor.wordWrap'),
  lineNumbers: settingsStore.get('editor.lineNumbers'),
  renderWhitespace: settingsStore.get('editor.renderWhitespace'),
  smoothScrolling: settingsStore.get('editor.smoothScrolling'),
  stickyScroll: { enabled: settingsStore.get('editor.stickyScroll') },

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
  linkedEditing: settingsStore.get('editor.linkedEditing')
}))

async function saveTab(): Promise<void> {
  const tab = props.tab
  console.log(
    `[CodeTab:save] Entry — id=${tab.id} isDirty=${tab.isDirty} isFormatting=${isFormatting} isSaving=${isSaving} filepath=${tab.filepath}`
  )
  if (!tab.isDirty || isFormatting || isSaving) {
    console.log(
      `[CodeTab:save] BAILED — isDirty=${tab.isDirty} isFormatting=${isFormatting} isSaving=${isSaving}`
    )
    return
  }

  let contentToSave = tab.content
  console.log(`[CodeTab:save] contentToSave length=${contentToSave.length} (from store)`)

  if (settingsStore.get('editor.formatOnSave') && editorRef.value) {
    const model = editorRef.value.getModel()
    if (model) {
      isFormatting = true
      console.log(`[CodeTab:save] Formatting — lang=${model.getLanguageId()}`)
      try {
        const formatted = await formatCode(contentToSave, model.getLanguageId(), tab.filepath)
        console.log(
          `[CodeTab:save] Format done — changed=${formatted !== contentToSave} newLen=${formatted.length}`
        )
        if (formatted !== contentToSave) {
          contentToSave = formatted
          codeStore.markDirty(tab.id, formatted)
          await nextTick()
        }
      } catch (err) {
        console.error('[CodeTab:save] Format FAILED:', err)
      } finally {
        isFormatting = false
      }
    } else {
      console.log('[CodeTab:save] No model — skipping format')
    }
  } else {
    console.log(
      `[CodeTab:save] Skipping format — formatOnSave=${settingsStore.get('editor.formatOnSave')} hasEditor=${!!editorRef.value}`
    )
  }

  isSaving = true
  console.log(
    `[CodeTab:save] Writing file — isSettings=${tab.filepath === settingsFilePath} contentLen=${contentToSave.length}`
  )
  try {
    await (tab.filepath === settingsFilePath
      ? window.api.settingsWriteFile(contentToSave)
      : window.api.fsWriteFile(tab.filepath, contentToSave))
    console.log(`[CodeTab:save] Write SUCCESS — calling markSaved`)
    codeStore.markSaved(tab.id, contentToSave)
    console.log(`[CodeTab:save] markSaved done — isDirty=${tab.isDirty}`)
  } catch (err) {
    console.error('[CodeTab:save] Write FAILED:', err)
  } finally {
    isSaving = false
    console.log(`[CodeTab:save] Complete — isSaving reset to false`)
  }
}

function scheduleAutoSave(): void {
  if (isFormatting) return
  if (settingsStore.get('editor.autoSave') !== 'afterDelay') return
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(() => {
    saveTab()
    autoSaveTimer = null
  }, settingsStore.get('editor.autoSaveDelay'))
}

function onContentChange(value: string | undefined): void {
  if (isFormatting) {
    console.log(`[CodeTab:onChange] SUPPRESSED — isFormatting=true id=${props.tab.id}`)
    return
  }
  const content = value ?? ''
  codeStore.markDirty(props.tab.id, content)
  scheduleAutoSave()
  syncExtraLib(props.tab.filepath, content)
}

function onEditorMount(
  editor: monaco.editor.IStandaloneCodeEditor,
  monacoInstance: typeof monaco
): void {
  editorRef.value = editor
  codeStore.registerEditor(props.tab.id, editor)
  codeStore.registerSaveFn(props.tab.id, saveTab)
  codeStore.consumePendingReveal(props.tab.id)
  syncExtraLib(props.tab.filepath, props.tab.content)

  editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
    console.log(`[CodeTab:Ctrl+S] Keybinding fired — id=${props.tab.id}`)
    saveTab()
  })

  editor.addAction({
    id: 'allurbase.pinToChat',
    label: 'Pin to Chat',
    contextMenuGroupId: '9_cutcopypaste',
    contextMenuOrder: 99,
    precondition: 'editorHasSelection',
    run: (ed) => {
      const selection = ed.getSelection()
      const model = ed.getModel()
      if (!selection || selection.isEmpty() || !model) return
      const selectedText = model.getValueInRange(selection)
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

  editor.onKeyDown(() => {
    if (props.tab.preview) {
      codeStore.pinTab(props.tab.id)
    }
  })

  editor.onDidBlurEditorText(() => {
    if (settingsStore.get('editor.autoSave') === 'onFocusChange') {
      saveTab()
    }
  })

  editor.onDidPaste(() => {
    if (settingsStore.get('editor.formatOnPaste')) {
      formatEditorContent(editor).catch(() => {})
    }
  })

  editor.onDidChangeCursorSelection(() => {
    updateDragHandle(editor)
  })

  editor.onDidScrollChange(() => {
    updateDragHandle(editor)
  })
}

onUnmounted(() => {
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  codeStore.unregisterEditor(props.tab.id)
  codeStore.unregisterSaveFn(props.tab.id)
  removeExtraLib(props.tab.filepath)
})
</script>

<style scoped>
.code-tab-container {
  position: relative;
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
