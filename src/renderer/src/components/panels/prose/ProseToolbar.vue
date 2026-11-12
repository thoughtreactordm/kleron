<template>
  <PanelHeader>
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <template v-if="editor">
        <UEditorToolbar
          :editor="editor"
          :items="formattingItems"
          layout="fixed"
        >
          <template #link>
            <ProseLinkPopover :editor="editor" />
          </template>
        </UEditorToolbar>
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
      <UDropdownMenu
        v-if="overflowItems.length"
        :items="overflowItems"
      >
        <UButton
          icon="i-lucide-ellipsis"
          size="sm"
          color="neutral"
          variant="ghost"
          aria-label="More actions"
        />
      </UDropdownMenu>
    </div>
  </PanelHeader>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { DropdownMenuItem, EditorToolbarItem, TabsItem } from '@nuxt/ui'
import { useProseStore } from '@renderer/stores/prose'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { useProsePins } from '@renderer/composables/useProsePins'
import { useProsePromote } from '@renderer/composables/useProsePromote'
import { splitFrontmatter } from '@renderer/utils/frontmatter'
import type { ProseMode, ProseTab } from '@renderer/types'
import { addPropertyItems } from './ProseProperties.vue'
import ProseLinkPopover from './ProseLinkPopover.vue'
import PanelHeader from '../_shared/PanelHeader.vue'

const props = defineProps<{
  tab: ProseTab
  /** The WYSIWYG editor; absent in source mode. */
  editor?: Editor
}>()

const emit = defineEmits<{ save: [] }>()

const proseStore = useProseStore()
const { resolve } = useShortcuts()
const { inPin } = useProsePins()
const { canPromote } = useProsePromote()

/** Untitled, or a file outside every pin (spec D13). */
const loose = computed(() => !props.tab.filepath || !inPin(props.tab.filepath))

// Docs with frontmatter add properties from the block itself.
const hasFrontmatter = computed(() => splitFrontmatter(props.tab.content).frontmatter !== '')
const propertyItems = computed(() => addPropertyItems(props.tab))

const overflowItems = computed<DropdownMenuItem[]>(() =>
  canPromote(props.tab.filepath)
    ? [
        {
          label: 'Promote to Wiki…',
          icon: 'i-lucide-book-up',
          onSelect: () => (proseStore.promotePath = props.tab.filepath)
        }
      ]
    : []
)

const MODE_ITEMS: TabsItem[] = [
  { label: 'WYSIWYG', value: 'wysiwyg', icon: 'i-lucide-pilcrow' },
  { label: 'Source', value: 'source', icon: 'i-lucide-code-xml' }
]

const toggleKbds = computed(() => {
  const binding = resolve('prose.toggleSource')
  return binding && !binding.includes(' ') ? binding.split('_') : []
})

// Only what the house style writes (see proseFidelity): no underline or alignment.
const formattingItems = [
  [
    { kind: 'mark', mark: 'bold', icon: 'i-lucide-bold', tooltip: { text: 'Bold' } },
    { kind: 'mark', mark: 'italic', icon: 'i-lucide-italic', tooltip: { text: 'Italic' } },
    {
      kind: 'mark',
      mark: 'strike',
      icon: 'i-lucide-strikethrough',
      tooltip: { text: 'Strikethrough' }
    },
    { kind: 'mark', mark: 'code', icon: 'i-lucide-code', tooltip: { text: 'Inline code' } },
    { slot: 'link' as const }
  ],
  [
    { kind: 'heading', level: 1, icon: 'i-lucide-heading-1', tooltip: { text: 'Heading 1' } },
    { kind: 'heading', level: 2, icon: 'i-lucide-heading-2', tooltip: { text: 'Heading 2' } },
    { kind: 'heading', level: 3, icon: 'i-lucide-heading-3', tooltip: { text: 'Heading 3' } }
  ],
  [
    { kind: 'bulletList', icon: 'i-lucide-list', tooltip: { text: 'Bullet list' } },
    { kind: 'orderedList', icon: 'i-lucide-list-ordered', tooltip: { text: 'Numbered list' } },
    { kind: 'taskList', icon: 'i-lucide-list-checks', tooltip: { text: 'Task list' } },
    { kind: 'blockquote', icon: 'i-lucide-text-quote', tooltip: { text: 'Quote' } },
    { kind: 'codeBlock', icon: 'i-lucide-square-code', tooltip: { text: 'Code block' } }
  ]
] satisfies EditorToolbarItem[][]
</script>
