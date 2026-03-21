<template>
  <div class="flex h-full overflow-hidden">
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
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import SpecToolbar from '@renderer/components/SpecToolbar.vue'
import { useSpecStore } from '@renderer/stores/spec'
import { useEditorMenuItems } from '@renderer/composables/useEditorMenuItems'

const specStore = useSpecStore()
const { suggestionItems, emojiItems } = useEditorMenuItems()

const editorContent = computed({
  get: () => specStore.currentDoc?.content ?? '',
  set: (value: string) => specStore.updateContent(value)
})

onMounted(() => {
  if (!specStore.currentDoc) {
    specStore.newDoc()
  }
})
</script>
