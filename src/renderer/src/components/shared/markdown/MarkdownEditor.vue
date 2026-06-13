<template>
  <div
    ref="containerRef"
    class="h-full w-full"
  />
</template>

<script setup lang="ts">
import * as monaco from 'monaco-editor'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { acquireModel, releaseModel } from '@renderer/monaco/modelRegistry'
import { registerWikiCompletion } from '@renderer/monaco/wikiCompletion'

const props = withDefaults(
  defineProps<{
    modelValue: string
    filePath?: string
    enableWikiCompletion?: boolean
  }>(),
  { filePath: '', enableWikiCompletion: false }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  save: []
  'update:dirty': [dirty: boolean]
}>()

const settingsStore = useSettingsStore()

const containerRef = ref<HTMLElement | null>(null)
const editorRef = shallowRef<monaco.editor.IStandaloneCodeEditor | null>(null)

let baseline = ''
let acquiredPath: string | null = null
let suppressModelSync = false

const BUILTIN = new Set(['vs', 'vs-dark', 'hc-black'])
const initialEditorTheme = settingsStore.get('editor.theme')
const initialTheme = settingsStore.get('appearance.editorMatchUI')
  ? 'match-ui'
  : BUILTIN.has(initialEditorTheme)
    ? initialEditorTheme
    : 'vs-dark'

const monacoOptions = computed<monaco.editor.IStandaloneEditorConstructionOptions>(() => ({
  automaticLayout: true,
  fontSize: settingsStore.get('editor.fontSize'),
  fontFamily: settingsStore.get('editor.fontFamily'),
  fontLigatures: settingsStore.get('editor.fontLigatures'),
  lineHeight: settingsStore.get('editor.lineHeight'),
  minimap: { enabled: false },
  wordWrap: 'on',
  lineNumbers: settingsStore.get('editor.lineNumbers'),
  renderWhitespace: settingsStore.get('editor.renderWhitespace'),
  renderLineHighlight: settingsStore.get('editor.renderLineHighlight'),
  smoothScrolling: settingsStore.get('editor.smoothScrolling'),
  scrollBeyondLastLine: settingsStore.get('editor.scrollBeyondLastLine'),
  padding: {
    top: settingsStore.get('editor.padding.top'),
    bottom: settingsStore.get('editor.padding.bottom')
  },
  cursorBlinking: settingsStore.get('editor.cursorBlinking'),
  cursorStyle: settingsStore.get('editor.cursorStyle'),
  tabSize: settingsStore.get('editor.tabSize'),
  insertSpaces: settingsStore.get('editor.insertSpaces'),
  quickSuggestions: settingsStore.get('editor.quickSuggestions'),
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: settingsStore.get('editor.acceptSuggestionOnEnter'),
  hover: { enabled: settingsStore.get('editor.hover.enabled') }
}))

function refreshDirty(): void {
  const model = editorRef.value?.getModel()
  if (!model) return
  emit('update:dirty', model.getValue() !== baseline)
}

defineExpose({
  getEditor: () => editorRef.value,
  getContent: () => editorRef.value?.getModel()?.getValue() ?? '',
  resetBaseline(content?: string): void {
    baseline = content ?? editorRef.value?.getModel()?.getValue() ?? ''
    refreshDirty()
  }
})

onMounted(() => {
  if (props.enableWikiCompletion) registerWikiCompletion()

  const container = containerRef.value
  if (!container) return

  let model: monaco.editor.ITextModel
  if (props.filePath) {
    model = acquireModel(props.filePath, props.modelValue, 'markdown')
    acquiredPath = props.filePath
  } else {
    model = monaco.editor.createModel(props.modelValue, 'markdown')
  }
  baseline = props.modelValue

  const editor = monaco.editor.create(container, {
    ...monacoOptions.value,
    model,
    theme: initialTheme
  })
  editorRef.value = editor

  model.onDidChangeContent(() => {
    refreshDirty()
    if (!suppressModelSync) {
      emit('update:modelValue', model.getValue())
    }
  })

  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    emit('save')
  })

  refreshDirty()
})

watch(
  () => props.modelValue,
  (val) => {
    const model = editorRef.value?.getModel()
    if (!model || model.getValue() === val) return
    suppressModelSync = true
    model.setValue(val)
    suppressModelSync = false
  }
)

watch(monacoOptions, (opts) => editorRef.value?.updateOptions(opts), { deep: true })

onUnmounted(() => {
  const editor = editorRef.value
  editorRef.value = null
  const model = editor?.getModel()
  editor?.dispose()
  if (acquiredPath) {
    releaseModel(acquiredPath)
  } else {
    model?.dispose()
  }
})
</script>
