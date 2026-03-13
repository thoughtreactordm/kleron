<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default bg-default shrink-0">
    <UEditorToolbar v-if="editor" :editor="editor!" :items="formattingItems" layout="fixed" />
    <USeparator orientation="vertical" decorative class="h-6" />
    <span
      v-if="specStore.currentDoc?.isDirty"
      class="size-2 rounded-full bg-warning shrink-0"
      title="Unsaved changes"
    />
    <UButton
      icon="i-lucide-save"
      label="Save"
      size="sm"
      variant="soft"
      color="primary"
      :disabled="!specStore.currentDoc?.isDirty"
      @click="handleSave"
    />
    <UDropdownMenu
      :items="kickOffItems"
      size="sm"
      :modal="false"
      :content="{ align: 'end' }"
      :ui="{ content: 'w-48' }"
    >
      <UButton
        icon="i-lucide-play"
        label="Kick Off"
        trailing-icon="i-lucide-chevron-down"
        size="sm"
        variant="soft"
        color="neutral"
        :disabled="!specStore.currentDoc"
        title="Kick off agent with current spec"
      />
    </UDropdownMenu>
  </div>
</template>

<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3'
import type { DropdownMenuItem, EditorToolbarItem } from '@nuxt/ui'
import { computed } from 'vue'
import { useSpecStore } from '@renderer/stores/spec'
import { useSpecFiles } from '@renderer/composables/useSpecFiles'
import { useKickoff } from '@renderer/composables/useKickoff'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'

defineProps<{
  editor: Editor | undefined
}>()

const specStore = useSpecStore()
const { saveDoc } = useSpecFiles()
const { kickoff } = useKickoff()
const { agents } = useAgentConfig()
const toast = useToast()

const kickOffItems = computed<DropdownMenuItem[][]>(() => [
  agents.value.map((agent) => ({
    label: agent.label,
    icon: 'i-lucide-play',
    onSelect: () => kickoff({ agent, source: 'spec', specDoc: specStore.currentDoc ?? null })
  }))
])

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
    toast.add({
      title: 'Save failed',
      description: err instanceof Error ? err.message : 'Unknown error',
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}
</script>
