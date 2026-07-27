<template>
  <UModal
    v-model:open="isOpen"
    title="Go to Line"
    :description="hint"
    :ui="{ content: 'max-w-sm' }"
    @after:leave="restoreFocus"
  >
    <template #body>
      <UInput
        ref="inputRef"
        v-model="spec"
        size="md"
        autofocus
        placeholder="Line, or line:column"
        autocomplete="off"
        spellcheck="false"
        :color="valid ? 'neutral' : 'error'"
        :highlight="!valid"
        :ui="{ root: 'w-full', base: 'font-mono' }"
        @keydown.enter.prevent="submit"
      />
    </template>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="isOpen = false"
        />
        <UButton
          label="Go"
          :disabled="!valid || spec.length === 0"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Go-to-line prompt. CodeMirror's `gotoLine` opens a panel of bare form
 * controls above the document; this is the same command behind a Nuxt UI modal,
 * with the parsing (`120`, `120:8`, `+20`, `-20`) living in `jumpToLine`.
 */

import { computed, ref } from 'vue'
import type { EditorView } from '@codemirror/view'
import { jumpToLine } from '@renderer/codemirror'

const props = defineProps<{
  getView: () => EditorView | null
}>()

const isOpen = ref(false)
const spec = ref('')
const inputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

const lineCount = ref(1)
const valid = computed(
  () => spec.value.length === 0 || /^[+-]?\d+(?::\d+)?$/.test(spec.value.trim())
)

/** Doubles as the validation message — the modal's own description slot. */
const hint = computed(() =>
  valid.value
    ? `1 to ${lineCount.value}. Prefix with + or - to jump relative.`
    : 'Not a line number.'
)

function submit(): void {
  const view = props.getView()
  if (!view || !jumpToLine(view, spec.value)) return
  isOpen.value = false
}

/** The modal returns focus to its trigger, and there isn't one — the editor is. */
function restoreFocus(): void {
  props.getView()?.focus()
}

function open(): void {
  const view = props.getView()
  if (view) {
    lineCount.value = view.state.doc.lines
    spec.value = String(view.state.doc.lineAt(view.state.selection.main.head).number)
  }
  isOpen.value = true
  // `autofocus` lands the caret in the field; select so typing replaces the
  // current line number rather than appending to it.
  requestAnimationFrame(() => inputRef.value?.inputRef?.select())
}

defineExpose({ open })
</script>
