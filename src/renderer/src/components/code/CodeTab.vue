<template>
  <VueMonacoEditor
    style="height: 100%"
    :language="tab.language"
    :value="tab.content"
    :theme="initialTheme"
    :options="monacoOptions"
    @change="onContentChange"
    @mount="onEditorMount"
  />
</template>

<script setup lang="ts">
import { VueMonacoEditor } from '@guolao/vue-monaco-editor'
import * as monaco from 'monaco-editor'
import { computed, onUnmounted, ref } from 'vue'
import type { CodeTab } from '@renderer/types/code'
import { useCodeStore } from '@renderer/stores/code'
import { useSettingsStore, settingsFilePath } from '@renderer/stores/settings'
import { formatEditorContent } from '@renderer/monaco/prettierFormatter'
import { syncExtraLib, removeExtraLib } from '@renderer/monaco/tsConfig'

const props = defineProps<{
  tab: CodeTab
}>()

const codeStore = useCodeStore()
const settingsStore = useSettingsStore()

const editorRef = ref<monaco.editor.IStandaloneCodeEditor | null>(null)
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null

// Capture a safe initial theme for editor creation only.  Runtime theme
// changes are handled globally by useThemeSync (monaco.editor.setTheme).
// Passing a reactive theme prop causes VueMonacoEditor's internal watcher to
// race with useThemeSync — calling setTheme synchronously before the async
// community-theme load has defined the theme, which falls back to the light
// theme and poisons Monaco's global state.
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
  if (!tab.isDirty) return

  if (settingsStore.get('editor.formatOnSave') && editorRef.value) {
    try {
      await editorRef.value.getAction('editor.action.formatDocument')?.run()
    } catch {
      // No formatter registered for this language — save anyway
    }
  }

  const savePromise =
    tab.filepath === settingsFilePath
      ? window.api.settingsWriteFile(tab.content)
      : window.api.fsWriteFile(tab.filepath, tab.content)

  savePromise
    .then(() => {
      codeStore.markSaved(tab.id)
    })
    .catch((err) => {
      console.error('[CodeTab] Save failed:', err)
    })
}

function scheduleAutoSave(): void {
  if (settingsStore.get('editor.autoSave') !== 'afterDelay') return
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  autoSaveTimer = setTimeout(() => {
    saveTab()
    autoSaveTimer = null
  }, settingsStore.get('editor.autoSaveDelay'))
}

function onContentChange(value: string | undefined): void {
  const content = value ?? ''
  codeStore.markDirty(props.tab.id, content)
  scheduleAutoSave()
  // Keep the TS worker in sync so cross-file type resolution reflects edits
  syncExtraLib(props.tab.filepath, content)
}

function onEditorMount(
  editor: monaco.editor.IStandaloneCodeEditor,
  monacoInstance: typeof monaco
): void {
  editorRef.value = editor
  codeStore.registerEditor(props.tab.id, editor)
  // Apply any pending source-jump reveal (set by WS-C picker source-jump).
  codeStore.consumePendingReveal(props.tab.id)
  // Register initial file content with the TS worker for cross-file resolution
  syncExtraLib(props.tab.filepath, props.tab.content)

  editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => saveTab())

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
      formatEditorContent(editor).catch(() => {
        // Formatting errors are non-fatal — paste already succeeded
      })
    }
  })
}

onUnmounted(() => {
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer)
  codeStore.unregisterEditor(props.tab.id)
  removeExtraLib(props.tab.filepath)
})
</script>
