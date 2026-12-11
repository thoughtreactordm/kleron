<template>
  <div
    ref="containerRef"
    class="h-full w-full"
  />
</template>

<script setup lang="ts">
import { Prec, type Extension } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { createEditor, type EditorHandle } from '@renderer/codemirror/createEditor'
import { wikiCompletion } from '@renderer/codemirror/wikiCompletion'

const props = withDefaults(
  defineProps<{
    modelValue: string
    filePath?: string
    enableWikiCompletion?: boolean
    /** Extra extensions from the host surface, read once at mount. */
    extensions?: Extension
  }>(),
  { filePath: '', enableWikiCompletion: false, extensions: () => [] }
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  save: []
  'update:dirty': [dirty: boolean]
}>()

const containerRef = ref<HTMLElement | null>(null)

// Plain `let`, as in CodeTab: nothing in the template reads the handle, and a
// Vue proxy over an EditorView's internal graph is a hazard rather than a
// convenience.
let handle: EditorHandle | null = null

/** Text the document is compared against for the dirty flag. */
let baseline = ''
/** Set while pushing `modelValue` in, so the echo is not emitted back out. */
let suppressModelSync = false

function refreshDirty(): void {
  if (!handle) return
  emit('update:dirty', handle.getValue() !== baseline)
}

defineExpose({
  getEditor: () => handle?.view ?? null,
  getContent: () => handle?.getValue() ?? '',
  resetBaseline(content?: string): void {
    baseline = content ?? handle?.getValue() ?? ''
    refreshDirty()
  }
})

onMounted(() => {
  const container = containerRef.value
  if (!container) return

  baseline = props.modelValue

  handle = createEditor({
    parent: container,
    // A path makes the document registry-backed (shared with any other view on
    // the same file, and surviving a close/reopen); the kanban card body passes
    // none and gets a scratch buffer, exactly as it did under the previous engine.
    path: props.filePath || undefined,
    doc: props.modelValue,
    // Forced rather than derived from the path: a card body has no path at all,
    // and both surfaces are markdown regardless.
    languageId: 'markdown',
    extensions: [
      // Prose wraps unconditionally here — `editor.wordWrap` governs code, and
      // the previous engine's options for this component hardcoded `wordWrap: 'on'` for the
      // same reason. Harmless alongside the settings-driven wrap compartment:
      // both feed the same facet.
      EditorView.lineWrapping,
      props.enableWikiCompletion ? wikiCompletion(() => props.filePath) : [],
      props.extensions,
      // Above the default keymap so the host's save always wins.
      Prec.high(
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              emit('save')
              return true
            }
          }
        ])
      )
    ],
    onChange: (doc) => {
      refreshDirty()
      if (!suppressModelSync) emit('update:modelValue', doc.toString())
    }
  })

  refreshDirty()
})

watch(
  () => props.modelValue,
  (val) => {
    if (!handle || handle.getValue() === val) return
    // `setDoc` dispatches synchronously, so the flag is still up when the
    // change listener runs.
    suppressModelSync = true
    handle.setDoc(val)
    suppressModelSync = false
  }
)

onUnmounted(() => {
  // One call tears down the view, its settings watchers, the resize observer and
  // the registry hold; the document itself outlives it until the last holder
  // releases it.
  handle?.destroy()
  handle = null
})
</script>
