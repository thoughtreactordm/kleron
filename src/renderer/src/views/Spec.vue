<template>
  <div ref="containerRef" class="flex h-full overflow-hidden">
    <!-- Left: Spec editor (~60% default, min 300px) -->
    <div class="shrink-0 flex flex-col overflow-hidden" :style="{ width: leftPanelWidth + 'px' }">
      <UEditor
        v-if="specStore.currentDoc"
        v-slot="{ editor }"
        v-model="editorContent"
        content-type="markdown"
        placeholder="Write your spec... (type / for commands, : for emoji)"
        class="flex-1 min-h-0 flex flex-col"
        :ui="{ content: 'overflow-y-auto' }"
      >
        <SpecToolbar :editor="editor" />
        <UEditorDragHandle :editor="editor" />
        <UEditorSuggestionMenu :editor="editor" :items="suggestionItems" />
        <UEditorEmojiMenu :editor="editor" :items="emojiItems" />
      </UEditor>
      <div v-else class="flex-1 flex items-center justify-center text-muted">
        <div class="text-center">
          <UIcon name="i-lucide-file-text" class="mx-auto mb-3 size-10 text-neutral-600" />
          <p class="text-sm">Open a spec from the file explorer or create a new one</p>
        </div>
      </div>
    </div>

    <!-- Drag handle -->
    <div
      class="relative w-2 shrink-0 cursor-ew-resize hover:bg-primary/20 active:bg-primary/30 flex items-center justify-center z-10 border-x border-default"
      @mousedown="startResize"
    >
      <div class="h-8 w-0.5 rounded-full bg-muted" />
    </div>

    <!-- Right: Timeline (min 240px) -->
    <div class="flex-1 min-w-60 min-h-0 overflow-auto">
      <Timeline />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from 'vue'
import Timeline from '@renderer/components/Timeline.vue'
import SpecToolbar from '@renderer/components/SpecToolbar.vue'
import { useSpecStore } from '@renderer/stores/spec'
import { useEditorMenuItems } from '@renderer/composables/useEditorMenuItems'

const specStore = useSpecStore()
const { suggestionItems, emojiItems } = useEditorMenuItems()
const containerRef = ref<HTMLElement | null>(null)

const MIN_LEFT = 300
const MIN_RIGHT = 240

const leftPanelWidth = ref(600)
const isResizing = ref(false)

const editorContent = computed({
  get: () => specStore.currentDoc?.content ?? '',
  set: (value: string) => specStore.updateContent(value)
})

function startResize(e: MouseEvent): void {
  e.preventDefault()
  isResizing.value = true
  document.body.style.cursor = 'ew-resize'
  document.body.style.userSelect = 'none'
}

function onMouseMove(e: MouseEvent): void {
  if (!isResizing.value || !containerRef.value) return
  const containerWidth = containerRef.value.offsetWidth
  const newLeft = leftPanelWidth.value + e.movementX
  const maxLeft = containerWidth - MIN_RIGHT - 8 // 8px for handle
  leftPanelWidth.value = Math.max(MIN_LEFT, Math.min(newLeft, maxLeft))
}

function onMouseUp(): void {
  isResizing.value = false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
}

onMounted(() => {
  if (!specStore.currentDoc) {
    specStore.newDoc()
  }
  if (containerRef.value) {
    leftPanelWidth.value = Math.round(containerRef.value.offsetWidth * 0.6)
  }
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', onMouseUp)
})

onUnmounted(() => {
  window.removeEventListener('mousemove', onMouseMove)
  window.removeEventListener('mouseup', onMouseUp)
})
</script>
