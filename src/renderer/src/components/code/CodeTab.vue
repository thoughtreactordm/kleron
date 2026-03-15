<template>
  <VueMonacoEditor
    style="height: 100%"
    :language="tab.language"
    :value="tab.content"
    :theme="theme"
    :options="monacoOptions"
    @change="onContentChange"
    @mount="onEditorMount"
  />
</template>

<script setup lang="ts">
import { VueMonacoEditor } from '@guolao/vue-monaco-editor'
import * as monaco from 'monaco-editor'
import { computed, onUnmounted } from 'vue'
import type { CodeTab } from '@renderer/types/code'
import { useCodeStore } from '@renderer/stores/code'
import { useEditorSettings } from '@renderer/composables/useEditorSettings'

const props = defineProps<{
  tab: CodeTab
}>()

const codeStore = useCodeStore()
const { fontFamily, fontSize, theme } = useEditorSettings()

const monacoOptions = computed(() => ({
  automaticLayout: true,
  minimap: { enabled: true },
  fontSize: fontSize.value,
  fontFamily: fontFamily.value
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
  codeStore.registerEditor(props.tab.id, editor)
  editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => saveTab())
  editor.onKeyDown(() => {
    if (props.tab.preview) {
      codeStore.pinTab(props.tab.id)
    }
  })
}

onUnmounted(() => {
  codeStore.unregisterEditor(props.tab.id)
})
</script>
