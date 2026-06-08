<template>
  <!-- Diff nav toolbar rendered above the diff editor -->
  <div class="flex flex-col h-full overflow-hidden">
    <div class="flex items-center gap-1 px-2 py-1 border-b border-default shrink-0">
      <UTooltip :text="isSideBySide ? 'Switch to inline diff' : 'Switch to side-by-side diff'">
        <UButton
          :icon="isSideBySide ? 'i-lucide-columns-2' : 'i-lucide-align-left'"
          size="xs"
          variant="ghost"
          color="neutral"
          :title="isSideBySide ? 'Switch to inline diff' : 'Switch to side-by-side diff'"
          @click="toggleSideBySide"
        />
      </UTooltip>
      <div class="h-4 w-px bg-[var(--ui-border)] mx-1" />
      <UTooltip text="Previous change">
        <UButton
          icon="i-lucide-chevron-up"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Previous change"
          @click="goToPrevDiff"
        />
      </UTooltip>
      <UTooltip text="Next change">
        <UButton
          icon="i-lucide-chevron-down"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Next change"
          @click="goToNextDiff"
        />
      </UTooltip>
      <span class="ml-auto text-xs text-muted select-none">
        {{ tab.readOnly ? 'Read-only diff' : 'Editable diff' }}
      </span>
    </div>

    <div
      ref="containerRef"
      class="flex-1 min-h-0"
    />
  </div>
</template>

<script setup lang="ts">
import * as monaco from 'monaco-editor'
import { ref, watch, onMounted, onUnmounted } from 'vue'
import type { DiffTab } from '@renderer/types/code'
import { useCodeStore } from '@renderer/stores/code'
import { useSettingsStore } from '@renderer/stores/settings'

const props = defineProps<{ tab: DiffTab }>()

const codeStore = useCodeStore()
const settingsStore = useSettingsStore()
const containerRef = ref<HTMLElement | null>(null)

let diffEditor: monaco.editor.IStandaloneDiffEditor | null = null
const isSideBySide = ref(false)

// Safe initial theme for editor creation — useThemeSync handles runtime changes.
const BUILTIN = new Set(['vs', 'vs-dark', 'hc-black'])
const initialEditorTheme = settingsStore.get('editor.theme')
const initialTheme = settingsStore.get('appearance.editorMatchUI')
  ? 'match-ui'
  : BUILTIN.has(initialEditorTheme)
    ? initialEditorTheme
    : 'vs-dark'

function buildEditorOptions(): monaco.editor.IDiffEditorConstructionOptions {
  return {
    automaticLayout: true,
    renderSideBySide: isSideBySide.value,
    readOnly: props.tab.readOnly,
    fontSize: settingsStore.get('editor.fontSize'),
    fontFamily: settingsStore.get('editor.fontFamily'),
    fontLigatures: settingsStore.get('editor.fontLigatures'),
    minimap: { enabled: false },
    wordWrap: settingsStore.get('editor.wordWrap'),
    lineNumbers: settingsStore.get('editor.lineNumbers'),
    smoothScrolling: settingsStore.get('editor.smoothScrolling'),
    scrollBeyondLastLine: false
  }
}

function setModels(): void {
  if (!diffEditor) return
  const original = monaco.editor.createModel(props.tab.original, props.tab.language)
  const modified = monaco.editor.createModel(props.tab.modified, props.tab.language)
  diffEditor.setModel({ original, modified })
}

onMounted(() => {
  if (!containerRef.value) return
  diffEditor = monaco.editor.createDiffEditor(containerRef.value, buildEditorOptions())
  setModels()
  codeStore.registerDiffEditor(props.tab.id, diffEditor)

  monaco.editor.setTheme(initialTheme)
})

onUnmounted(() => {
  // Dispose models to avoid memory leaks before destroying the editor
  const model = diffEditor?.getModel()
  model?.original?.dispose()
  model?.modified?.dispose()
  diffEditor?.dispose()
  diffEditor = null
  codeStore.unregisterDiffEditor(props.tab.id)
})

// React to content/language changes (e.g. agent updates the diff)
watch(
  () => [props.tab.original, props.tab.modified, props.tab.language] as const,
  () => {
    if (!diffEditor) return
    const model = diffEditor.getModel()
    if (!model) {
      setModels()
      return
    }
    monaco.editor.setModelLanguage(model.original, props.tab.language)
    monaco.editor.setModelLanguage(model.modified, props.tab.language)
    model.original.setValue(props.tab.original)
    model.modified.setValue(props.tab.modified)
  }
)

function toggleSideBySide(): void {
  isSideBySide.value = !isSideBySide.value
  diffEditor?.updateOptions({ renderSideBySide: isSideBySide.value })
}

function goToNextDiff(): void {
  diffEditor?.getModifiedEditor().trigger('keyboard', 'editor.action.diffReview.next', null)
}

function goToPrevDiff(): void {
  diffEditor?.getModifiedEditor().trigger('keyboard', 'editor.action.diffReview.prev', null)
}
</script>
