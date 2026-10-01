<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default bg-default shrink-0">
    <UEditorToolbar
      v-if="editor"
      :editor="editor!"
      :items="formattingItems"
      layout="fixed"
    />
    <USeparator
      orientation="vertical"
      decorative
      class="h-6"
    />
    <UTooltip text="Unsaved changes">
      <span
        v-if="proseStore.activeTab?.isDirty"
        class="size-2 rounded-full bg-warning shrink-0"
      />
    </UTooltip>
    <UButton
      icon="i-lucide-save"
      label="Save"
      size="sm"
      variant="soft"
      color="primary"
      :disabled="!proseStore.activeTab?.isDirty"
      @click="handleSave"
    />
  </div>
</template>

<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3'
import type { EditorToolbarItem } from '@nuxt/ui'
import { useProseStore } from '@renderer/stores/prose'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { notifyError } from '@renderer/utils/notifyError'

defineProps<{
  editor: Editor | undefined
}>()

const proseStore = useProseStore()
const { saveDoc } = useProseFiles()
const toast = useToast()

const formattingItems: EditorToolbarItem[] = [
  { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold' },
  { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic' },
  { kind: 'mark', mark: 'code', icon: 'i-lucide-code' },
  { kind: 'heading', level: 1, icon: 'i-lucide-heading-1' },
  { kind: 'bulletList', icon: 'i-lucide-list' }
]

async function handleSave(): Promise<void> {
  try {
    await saveDoc()
    toast.add({ title: 'Saved', color: 'success', icon: 'i-lucide-check' })
  } catch (err) {
    notifyError({
      title: 'Save failed',
      description: `${err instanceof Error ? err.message : 'Unknown error'}. Check the file is writable, then save again.`
    })
  }
}
</script>
