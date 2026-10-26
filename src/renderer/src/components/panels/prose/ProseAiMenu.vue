<template>
  <UEditorToolbar
    :editor="editor"
    :items="items"
    layout="bubble"
    plugin-key="proseAiBubble"
    :should-show="shouldShow"
  >
    <template #instruction>
      <UInput
        v-model="instruction"
        size="xs"
        placeholder="Rewrite as…"
        icon="i-lucide-sparkles"
        class="w-44"
        aria-label="Rewrite with an instruction"
        @keydown.enter.prevent="runInstruction"
        @keydown.esc.prevent="editor.commands.focus()"
      />
    </template>
  </UEditorToolbar>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import type { Editor } from '@tiptap/vue-3'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { CellSelection } from '@tiptap/pm/tables'
import type { EditorToolbarItem } from '@nuxt/ui'
import { PROSE_AI_ACTIONS, type ProseAiAction } from '@shared/prose'
import { proseAiSuggestion, startProseAi } from '@renderer/composables/useProseAi'
import { PROSE_AI_ICONS, PROSE_AI_LABELS } from '@renderer/utils/proseAi'

/** The selection bubble: inline AI actions, plus a free-form rewrite instruction. */
const props = defineProps<{
  editor: Editor
  tabId: string
  docName?: string
}>()

const instruction = ref('')

function run(action: ProseAiAction, text?: string): void {
  startProseAi(props.tabId, props.editor, action, { instruction: text, docName: props.docName })
}

function runInstruction(): void {
  const text = instruction.value.trim()
  if (!text) return
  instruction.value = ''
  run('rewrite', text)
}

// Rewrite keeps its label; the rest are icons, so the bubble stays narrow.
const items: EditorToolbarItem[][] = [
  PROSE_AI_ACTIONS.map((action) => ({
    icon: PROSE_AI_ICONS[action],
    ...(action === 'rewrite'
      ? { label: PROSE_AI_LABELS[action] }
      : { tooltip: { text: PROSE_AI_LABELS[action] } }),
    'aria-label': PROSE_AI_LABELS[action],
    onClick: () => run(action)
  })),
  [{ slot: 'instruction' as const }]
]

/** A text selection outside code, in a focused editor, with no suggestion already pending. */
function shouldShow({
  view,
  state,
  element
}: {
  view: EditorView
  state: EditorState
  element: HTMLElement
}): boolean {
  const { selection } = state
  if (selection.empty || !props.editor.isEditable) return false
  // Selected cells get the table bubble instead.
  if (selection instanceof CellSelection) return false
  if (selection.$from.parent.type.spec.code) return false
  if (proseAiSuggestion(props.tabId)) return false
  if (!state.doc.textBetween(selection.from, selection.to).trim()) return false
  return view.hasFocus() || element.contains(document.activeElement)
}
</script>
