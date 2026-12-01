<template>
  <UPopover
    v-model:open="open"
    :ui="{ content: 'p-0.5' }"
  >
    <UTooltip text="Link">
      <UButton
        icon="i-lucide-link"
        color="neutral"
        active-color="primary"
        variant="ghost"
        active-variant="soft"
        size="sm"
        aria-label="Link"
        :active="active"
        :disabled="disabled"
      />
    </UTooltip>

    <template #content>
      <UInput
        v-model="url"
        aria-label="Link URL"
        autofocus
        name="url"
        type="url"
        variant="none"
        placeholder="Paste a link…"
        @keydown.enter.prevent="setLink"
      >
        <div class="flex items-center mr-0.5">
          <UButton
            icon="i-lucide-corner-down-left"
            variant="ghost"
            size="sm"
            aria-label="Apply link"
            :disabled="!url"
            @click="setLink"
          />
          <UButton
            icon="i-lucide-trash"
            color="neutral"
            variant="ghost"
            size="sm"
            aria-label="Remove link"
            :disabled="!active"
            @click="removeLink"
          />
        </div>
      </UInput>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Editor } from '@tiptap/vue-3'

// The toolbar's built-in `link` item asks via window.prompt, which Electron
// doesn't implement, so links get this popover instead.
const props = defineProps<{ editor: Editor }>()

const open = ref(false)
const url = ref('')

const active = computed(() => props.editor.isActive('link'))
const disabled = computed(() => props.editor.state.selection.empty && !active.value)

watch(open, (isOpen) => {
  if (isOpen) url.value = props.editor.getAttributes('link').href ?? ''
})

function setLink(): void {
  if (!url.value) return
  const chain = props.editor.chain().focus()
  if (props.editor.isActive('code')) chain.extendMarkRange('code')
  else chain.extendMarkRange('link')
  chain.setLink({ href: url.value }).run()
  open.value = false
}

function removeLink(): void {
  props.editor
    .chain()
    .focus()
    .extendMarkRange('link')
    .unsetLink()
    .setMeta('preventAutolink', true)
    .run()
  open.value = false
}
</script>
