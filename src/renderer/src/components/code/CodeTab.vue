<template>
  <VueMonacoEditor
    style="height: 100%"
    :language="tab.language"
    :value="tab.content"
    theme="vs-dark"
    :options="monacoOptions"
    @change="onContentChange"
    @mount="onEditorMount"
  />
</template>

<script setup lang="ts">
import { VueMonacoEditor } from '@guolao/vue-monaco-editor'
import * as monaco from 'monaco-editor'
import { computed } from 'vue'
import type { CodeTab } from '@renderer/types/code'
import { useCodeStore } from '@renderer/stores/code'

const props = defineProps<{
  tab: CodeTab
}>()

const codeStore = useCodeStore()

const monacoOptions = computed(() => ({
  automaticLayout: true,
  minimap: { enabled: true },
  fontSize: 14,
  fontFamily: "'Menlo', 'Monaco', 'Courier New', monospace"
}))

function onContentChange(value: string | undefined): void {
  codeStore.markDirty(props.tab.id, value ?? '')
}

function saveTab(): void {
  const tab = props.tab
  if (!tab.isDirty) return

  window.api
    .fsWriteFile(tab.filepath, tab.content)
    .then(() => {
      codeStore.markSaved(tab.id)
    })
    .catch((err) => {
      console.error('[CodeTab] Save failed:', err)
    })
}

function onEditorMount(
  editor: monaco.editor.IStandaloneCodeEditor,
  monacoInstance: typeof monaco
): void {
  editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => saveTab())
}
</script>
