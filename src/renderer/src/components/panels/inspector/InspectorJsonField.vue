<template>
  <div class="flex flex-col gap-1">
    <div
      ref="containerRef"
      class="max-h-64 min-h-16 overflow-auto rounded-md border border-default"
    />
    <p
      v-if="parseError"
      class="type-supporting text-error"
    >
      Not valid JSON yet: {{ parseError }}. The last valid value is kept.
    </p>
  </div>
</template>

<script setup lang="ts">
// A CodeMirror JSON editor for one property the form can't render natively
// (the §7.3 fallback list), with completion and linting from its schema.
import { Prec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { jsonSchema } from 'codemirror-json-schema'
import type { JSONSchema7 } from 'json-schema'
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { createEditor, type EditorHandle } from '@renderer/codemirror'

const props = defineProps<{
  modelValue: unknown
  /** The property's schema, with the root's `$defs` so local refs resolve. */
  schema: Record<string, unknown>
  disabled?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: unknown] }>()

const containerRef = ref<HTMLElement | null>(null)
const parseError = ref<string | null>(null)
let handle: EditorHandle | null = null
let suppress = false

const format = (value: unknown): string =>
  value === undefined ? '' : JSON.stringify(value, null, 2)

onMounted(() => {
  if (!containerRef.value) return
  handle = createEditor({
    parent: containerRef.value,
    doc: format(props.modelValue),
    languageId: 'json',
    readOnly: props.disabled,
    extensions: [
      EditorView.lineWrapping,
      Prec.highest(jsonSchema(props.schema as unknown as JSONSchema7))
    ],
    onChange: (doc) => {
      if (suppress) return
      const text = doc.toString()
      if (!text.trim()) {
        parseError.value = null
        emit('update:modelValue', undefined)
        return
      }
      try {
        const value: unknown = JSON.parse(text)
        parseError.value = null
        emit('update:modelValue', value)
      } catch (err) {
        parseError.value = err instanceof Error ? err.message : 'parse error'
      }
    }
  })
})

watch(
  () => props.modelValue,
  (value) => {
    if (!handle) return
    // Only replace the text when the value really moved (a reload), not on the
    // echo of the user's own edit, which would reset the caret.
    try {
      if (JSON.stringify(JSON.parse(handle.getValue() || 'null')) === JSON.stringify(value ?? null))
        return
    } catch {
      // The editor holds half-typed JSON: an outside value replaces it below.
    }
    suppress = true
    handle.setDoc(format(value))
    suppress = false
    parseError.value = null
  }
)

onUnmounted(() => {
  handle?.destroy()
  handle = null
})
</script>
