<template>
  <div class="flex items-center gap-2 px-3 py-2 border-b border-default bg-default shrink-0">
    <template v-if="editor">
      <UEditorToolbar
        :editor="editor"
        :items="formattingItems"
        layout="fixed"
      />
      <UDropdownMenu
        v-if="!hasFrontmatter"
        :items="propertyItems"
      >
        <UTooltip text="Add properties">
          <UButton
            icon="i-lucide-list-plus"
            size="sm"
            color="neutral"
            variant="ghost"
            aria-label="Add properties"
          />
        </UTooltip>
      </UDropdownMenu>
      <USeparator
        orientation="vertical"
        decorative
        class="h-6"
      />
    </template>
    <UTooltip text="Unsaved changes">
      <span
        v-if="tab.isDirty"
        class="size-2 rounded-full bg-warning shrink-0"
      />
    </UTooltip>
    <UButton
      icon="i-lucide-save"
      label="Save"
      size="sm"
      variant="soft"
      color="primary"
      :disabled="!tab.isDirty"
      @click="emit('save')"
    />
    <UTooltip
      v-if="loose"
      text="Save into a pinned folder"
    >
      <UButton
        icon="i-lucide-folder-input"
        label="Save to…"
        size="sm"
        variant="ghost"
        color="neutral"
        @click="proseStore.saveToTabId = tab.id"
      />
    </UTooltip>
    <UTooltip
      text="Toggle source mode"
      :kbds="toggleKbds"
    >
      <UTabs
        :model-value="tab.mode"
        :items="MODE_ITEMS"
        :content="false"
        variant="pill"
        size="xs"
        class="ml-auto"
        @update:model-value="(v: string | number) => proseStore.setMode(tab.id, v as ProseMode)"
      />
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { EditorToolbarItem, TabsItem } from '@nuxt/ui'
import { useProseStore } from '@renderer/stores/prose'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { useProsePins } from '@renderer/composables/useProsePins'
import { splitFrontmatter } from '@renderer/utils/frontmatter'
import type { ProseMode, ProseTab } from '@renderer/types'
import { addPropertyItems } from './ProseProperties.vue'

const props = defineProps<{
  tab: ProseTab
  /** The WYSIWYG editor; absent in source mode. */
  editor?: Editor
}>()

const emit = defineEmits<{ save: [] }>()

const proseStore = useProseStore()
const { resolve } = useShortcuts()
const { inPin } = useProsePins()

/** Untitled, or a file outside every pin (spec D13). */
const loose = computed(() => !props.tab.filepath || !inPin(props.tab.filepath))

// Docs with frontmatter add properties from the block itself.
const hasFrontmatter = computed(() => splitFrontmatter(props.tab.content).frontmatter !== '')
const propertyItems = computed(() => addPropertyItems(props.tab))

const MODE_ITEMS: TabsItem[] = [
  { label: 'WYSIWYG', value: 'wysiwyg', icon: 'i-lucide-pilcrow' },
  { label: 'Source', value: 'source', icon: 'i-lucide-code-xml' }
]

const toggleKbds = computed(() => {
  const binding = resolve('prose.toggleSource')
  return binding && !binding.includes(' ') ? binding.split('_') : []
})

const formattingItems: EditorToolbarItem[] = [
  { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold' },
  { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic' },
  { kind: 'mark', mark: 'code', icon: 'i-lucide-code' },
  { kind: 'heading', level: 1, icon: 'i-lucide-heading-1' },
  { kind: 'bulletList', icon: 'i-lucide-list' }
]
</script>
