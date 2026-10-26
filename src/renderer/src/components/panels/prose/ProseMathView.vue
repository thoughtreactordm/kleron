<template>
  <NodeViewWrapper
    :as="isBlock ? 'div' : 'span'"
    :class="isBlock ? 'my-2.5' : 'inline-block align-middle'"
  >
    <UPopover
      v-model:open="open"
      :content="{ side: 'bottom', align: 'start' }"
      @update:open="onOpenChange"
    >
      <!-- KaTeX output of the node's own TeX; trust is off, so it can't run anything. -->
      <component
        :is="isBlock ? 'div' : 'span'"
        role="button"
        tabindex="-1"
        :aria-label="isBlock ? 'Edit math block' : 'Edit inline math'"
        :class="[
          'cursor-pointer rounded-sm px-0.5 hover:bg-elevated',
          isBlock ? 'block overflow-x-auto py-2 text-center' : 'inline-block',
          selected || open ? 'ring ring-primary/50' : ''
        ]"
      >
        <span
          v-if="!tex"
          class="text-sm text-dimmed italic"
          v-text="isBlock ? 'Empty math block' : 'Empty math'"
        />
        <span
          v-else
          v-html="rendered"
        />
      </component>

      <template #content>
        <div class="flex w-96 flex-col gap-1.5 p-2">
          <UTextarea
            v-model="tex"
            autofocus
            autoresize
            :rows="isBlock ? 3 : 1"
            :maxrows="12"
            placeholder="TeX, e.g. e^{i\pi} + 1 = 0"
            :ui="{ base: 'font-mono text-sm' }"
            aria-label="TeX source"
            @keydown.enter.exact="onEnter"
          />
          <p class="type-micro text-dimmed">
            {{ isBlock ? 'Written as $$…$$.' : 'Written as $…$. Enter to finish.' }}
            Esc to close.
          </p>
        </div>
      </template>
    </UPopover>
  </NodeViewWrapper>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import katex from 'katex'
import 'katex/dist/katex.min.css'

/**
 * `mathInline` / `mathBlock` (WS27-17): KaTeX output, with the TeX in a
 * popover. The node stores the source verbatim; block math keeps the newlines
 * just inside its `$$`, so the editor shows it trimmed and writes it back
 * wrapped the way it was.
 */
const props = defineProps(nodeViewProps)

const isBlock = computed(() => props.node.type.name === 'mathBlock')
const latex = computed(() => (props.node.attrs.latex as string) ?? '')

/** `\n…\n` for multi-line block math, as written; one-line `$$x$$` stays one line. */
const wrapped = computed(() => isBlock.value && /^\s*\n/.test(latex.value))

const tex = computed({
  get: () => (isBlock.value ? latex.value.trim() : latex.value),
  set: (value: string) => {
    const next = wrapped.value ? `\n${value.trim()}\n` : value
    if (next !== latex.value) props.updateAttributes({ latex: next })
  }
})

const rendered = computed(() =>
  katex.renderToString(tex.value, {
    displayMode: isBlock.value,
    throwOnError: false,
    trust: false
  })
)

// A freshly inserted node arrives empty and selected: open its editor.
const open = ref(props.selected && !tex.value.trim())
watch(
  () => props.selected,
  (selected) => {
    if (selected && !tex.value.trim()) open.value = true
  }
)

function onEnter(event: KeyboardEvent): void {
  if (isBlock.value) return
  event.preventDefault()
  open.value = false
  onOpenChange(false)
}

/**
 * Closing hands focus back to the editor, with the caret after inline math.
 * Empty inline math would write nothing, so it is removed.
 */
function onOpenChange(value: boolean): void {
  if (value) return
  const pos = props.getPos()
  if (typeof pos !== 'number') return
  const end = pos + props.node.nodeSize
  const chain = props.editor.chain().focus()
  if (isBlock.value) chain.run()
  else if (!tex.value.trim()) chain.deleteRange({ from: pos, to: end }).run()
  else chain.setTextSelection(end).run()
}
</script>
