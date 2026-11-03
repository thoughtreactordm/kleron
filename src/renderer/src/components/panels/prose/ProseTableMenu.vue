<template>
  <UEditorToolbar
    :editor="editor"
    :items="items"
    layout="bubble"
    plugin-key="proseTableBubble"
    :should-show="shouldShow"
  />
</template>

<script setup lang="ts">
import type { Editor } from '@tiptap/vue-3'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { CellSelection, isInTable } from '@tiptap/pm/tables'
import type { EditorToolbarItem } from '@nuxt/ui'
import type { TableAlign } from '@renderer/utils/proseRichBlocks'

/**
 * The table bubble (WS27-17): rows, columns and column alignment for the cell
 * under the caret. Only what a GFM table can hold, so no merging or resizing.
 */
const props = defineProps<{ editor: Editor }>()

type Action = (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>

function item(label: string, icon: string, action: Action): EditorToolbarItem {
  return {
    icon,
    tooltip: { text: label },
    'aria-label': label,
    onClick: () => action(props.editor.chain().focus()).run()
  }
}

const align = (value: TableAlign | null, label: string, icon: string): EditorToolbarItem =>
  item(label, icon, (c) => c.setColumnAlign(value))

const items: EditorToolbarItem[][] = [
  [
    item('Row above', 'i-lucide-arrow-up-to-line', (c) => c.addRowBefore()),
    item('Row below', 'i-lucide-arrow-down-to-line', (c) => c.addRowAfter()),
    item('Column left', 'i-lucide-arrow-left-to-line', (c) => c.addColumnBefore()),
    item('Column right', 'i-lucide-arrow-right-to-line', (c) => c.addColumnAfter())
  ],
  [
    align('left', 'Align left', 'i-lucide-align-left'),
    align('center', 'Align center', 'i-lucide-align-center'),
    align('right', 'Align right', 'i-lucide-align-right'),
    align(null, 'Default alignment', 'i-lucide-remove-formatting')
  ],
  [
    item('Delete row', 'i-lucide-between-horizontal-start', (c) => c.deleteRow()),
    item('Delete column', 'i-lucide-between-vertical-start', (c) => c.deleteColumn()),
    item('Delete table', 'i-lucide-trash', (c) => c.deleteTable())
  ]
]

/** A caret or cell selection inside a table, in a focused, editable editor. */
function shouldShow({
  view,
  state,
  element
}: {
  view: EditorView
  state: EditorState
  element: HTMLElement
}): boolean {
  if (!props.editor.isEditable || !isInTable(state)) return false
  // A text selection inside one cell belongs to the AI bubble.
  if (!state.selection.empty && !(state.selection instanceof CellSelection)) return false
  return view.hasFocus() || element.contains(document.activeElement)
}
</script>
