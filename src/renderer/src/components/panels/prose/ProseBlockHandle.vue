<template>
  <UEditorDragHandle
    v-slot="{ ui }"
    :editor="editor"
    nested
    @node-change="hovered = $event"
  >
    <UDropdownMenu
      v-slot="{ open }"
      :modal="false"
      :items="items"
      :content="{ side: 'left' }"
      :ui="{ content: 'w-48', label: 'text-xs' }"
      @update:open="onOpenChange"
    >
      <UButton
        icon="i-lucide-grip-vertical"
        color="neutral"
        variant="ghost"
        active-variant="soft"
        size="sm"
        aria-label="Drag to move, click for block actions"
        :active="open"
        :class="ui.handle()"
      />
    </UDropdownMenu>
  </UEditorDragHandle>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Editor, JSONContent } from '@tiptap/vue-3'
import { TextSelection } from '@tiptap/pm/state'
import type { DropdownMenuItem } from '@nuxt/ui'
import { mapEditorItems } from '@nuxt/ui/utils/editor'
import { useEditorMenuItems } from '@renderer/composables/useEditorMenuItems'
import { useProsePins } from '@renderer/composables/useProsePins'
import { headingAnchor } from '@renderer/utils/proseBlocks'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import { startProseAi } from '@renderer/composables/useProseAi'
import { PROSE_AI_ICONS, PROSE_AI_LABELS } from '@renderer/utils/proseAi'
import { useSettingsStore } from '@renderer/stores/settings'
import { PROSE_AI_ACTIONS } from '@shared/prose'
import type { ProseTab } from '@renderer/types'

const props = defineProps<{ editor: Editor; tab: ProseTab }>()

const { suggestionItems } = useEditorMenuItems()
const { refFor } = useProsePins()
const toast = useToast()
const settingsStore = useSettingsStore()

const hovered = ref<{ node: JSONContent; pos: number }>()
// Items are built when the menu opens, after the selection moves to the block.
const menuOpen = ref(false)

// The slash menu's block kinds, minus the divider, which nothing turns into.
const TURN_INTO = suggestionItems
  .flat()
  .filter((item) => 'kind' in item && item.kind !== 'horizontalRule')
  .map((item) => ({ ...item, description: undefined }))

/**
 * Lock the handle while the menu is open, and put the selection in the
 * hovered block: Turn into acts on the selection, not on a position.
 */
function onOpenChange(open: boolean): void {
  menuOpen.value = open
  const chain = props.editor.chain().setMeta('lockDragHandle', open)
  const pos = hovered.value?.pos
  const node = pos === undefined ? null : props.editor.state.doc.nodeAt(pos)
  if (open && pos !== undefined && node && !node.isLeaf) {
    chain.command(({ tr }) => {
      tr.setSelection(
        TextSelection.between(tr.doc.resolve(pos + 1), tr.doc.resolve(pos + node.nodeSize - 1))
      )
      return true
    })
  }
  chain.run()
}

/** `docs/guide.md#setup`: workspace-relative, so chat renders it as a file pill. */
async function copyHeadingLink(pos: number): Promise<void> {
  const anchor = headingAnchor(props.editor.state.doc, pos)
  if (anchor === null) return
  const path = props.tab.filepath ? (refFor(props.tab.filepath)?.relPath ?? props.tab.filename) : ''
  if (await copyToClipboard(`${path}#${anchor}`)) {
    toast.add({ title: 'Link copied', color: 'success', icon: 'i-lucide-check' })
  } else {
    notifyError({
      title: "Couldn't copy the link",
      description: 'The clipboard rejected the write. Click into the editor and try again.'
    })
  }
}

/**
 * Inline AI actions (WS27-14) on the whole block, or on a top-level heading's
 * whole section, so a section is one click instead of a long selection.
 */
function aiItems(pos: number, isSection: boolean): DropdownMenuItem[] {
  if (!settingsStore.get('prose.ai.enabled')) return []
  const docName = props.tab.filename || props.tab.title || undefined
  return [
    { type: 'label', label: isSection ? 'AI on this section' : 'AI on this block' },
    ...PROSE_AI_ACTIONS.map((action) => ({
      label: PROSE_AI_LABELS[action],
      icon: PROSE_AI_ICONS[action],
      onSelect: () => startProseAi(props.tab.id, props.editor, action, { docName, blockPos: pos })
    }))
  ]
}

const items = computed<DropdownMenuItem[][]>(() => {
  const pos = hovered.value?.pos
  if (!menuOpen.value || pos === undefined) return []
  const node = props.editor.state.doc.nodeAt(pos)
  const isHeading = node?.type.name === 'heading'
  const isSection = isHeading && props.editor.state.doc.resolve(pos).depth === 0
  const ai = node?.type.spec.code ? [] : aiItems(pos, isSection)
  return mapEditorItems(props.editor, [
    [{ label: 'Turn into', icon: 'i-lucide-repeat-2', children: TURN_INTO }],
    [
      { kind: 'duplicate', pos, label: 'Duplicate', icon: 'i-lucide-copy' },
      ...(isHeading
        ? [
            {
              label: 'Copy link to heading',
              icon: 'i-lucide-link',
              onSelect: () => void copyHeadingLink(pos)
            }
          ]
        : [])
    ],
    ...(ai.length ? [ai] : []),
    [{ kind: 'delete', pos, label: 'Delete', icon: 'i-lucide-trash', color: 'error' }]
  ]) as DropdownMenuItem[][]
})
</script>
