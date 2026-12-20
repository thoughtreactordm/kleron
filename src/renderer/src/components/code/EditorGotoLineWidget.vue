<template>
  <!-- `bg-elevated` overrides the `subtle` variant's `bg-elevated/50`: a
       floating widget is unreadable with the document showing through it. -->
  <UCard
    v-if="isOpen"
    variant="subtle"
    class="fx-overlay bg-elevated absolute top-2 left-1/2 z-20 -translate-x-1/2 shadow-lg"
    :ui="{ body: 'p-1 sm:p-1' }"
    @keydown.esc.stop.prevent="dismiss"
  >
    <div class="flex items-center gap-2">
      <UFieldGroup size="xs">
        <UInput
          ref="inputRef"
          v-model="spec"
          aria-label="Go to line"
          placeholder="Line, or line:column"
          autocomplete="off"
          spellcheck="false"
          :color="valid ? 'primary' : 'error'"
          :highlight="!valid"
          :ui="{ root: 'w-48', base: 'font-mono' }"
          @keydown.enter.prevent="submit"
        />
        <UTooltip text="Go to line">
          <UButton
            color="neutral"
            variant="outline"
            icon="i-tabler-corner-down-right"
            aria-label="Go to line"
            :disabled="!valid || spec.length === 0"
            @click="submit"
          />
        </UTooltip>
      </UFieldGroup>

      <UBadge
        :color="valid ? 'neutral' : 'error'"
        variant="subtle"
        size="sm"
        :label="hint"
        :ui="{ base: 'tabular-nums' }"
      />

      <USeparator
        orientation="vertical"
        decorative
        class="h-5"
      />

      <UTooltip text="Close">
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          icon="i-tabler-x"
          aria-label="Close go to line"
          @click="dismiss"
        />
      </UTooltip>
    </div>
  </UCard>
</template>

<script setup lang="ts">
/**
 * Go-to-line prompt, as a widget rather than a dialog.
 *
 * A modal is the wrong weight for this: it dims the document you are trying to
 * navigate and blocks the rest of the app for what is a one-field jump. This
 * floats at the top of the editor like the find widget, and previews as you
 * type — each keystroke scrolls the target into view without moving the caret,
 * so dismissing puts the scroll position back exactly as it was and only Enter
 * actually commits.
 *
 * Centred rather than right-aligned so it never collides with the find widget.
 */

import { computed, nextTick, ref, watch } from 'vue'
import type { EditorView } from '@codemirror/view'
import { jumpToLine, previewLine } from '@renderer/codemirror'

const props = defineProps<{
  getView: () => EditorView | null
}>()

const isOpen = ref(false)
const spec = ref('')
const lineCount = ref(1)
const inputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

/** Scroll offset to put back if the widget is dismissed rather than committed. */
let restoreScrollTop: number | null = null

const valid = computed(
  () => spec.value.length === 0 || /^[+-]?\d+(?::\d+)?$/.test(spec.value.trim())
)

const hint = computed(() => (valid.value ? `1–${lineCount.value}` : 'Not a line'))

watch(spec, () => {
  const view = props.getView()
  if (!view || !valid.value || spec.value.length === 0) return
  previewLine(view, spec.value)
})

function submit(): void {
  const view = props.getView()
  if (!view || !jumpToLine(view, spec.value)) return
  restoreScrollTop = null
  isOpen.value = false
}

function dismiss(): void {
  if (!isOpen.value) return
  const view = props.getView()
  if (view && restoreScrollTop !== null) view.scrollDOM.scrollTop = restoreScrollTop
  restoreScrollTop = null
  isOpen.value = false
  view?.focus()
}

function open(): void {
  const view = props.getView()
  if (view) {
    lineCount.value = view.state.doc.lines
    spec.value = String(view.state.doc.lineAt(view.state.selection.main.head).number)
    restoreScrollTop = view.scrollDOM.scrollTop
  }
  isOpen.value = true
  // A frame after the tick: when the command comes from the palette, its
  // teardown hands focus back to whatever held it before it opened.
  void nextTick(() => {
    requestAnimationFrame(() => {
      const input = inputRef.value?.inputRef
      input?.focus()
      input?.select()
    })
  })
}

defineExpose({ open, close: dismiss, isOpen })
</script>
