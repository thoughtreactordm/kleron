<template>
  <UModal
    :open="open"
    :title="title"
    :ui="{ content: 'sm:max-w-3xl' }"
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <pre
        tabindex="0"
        class="max-h-[75vh] overflow-y-auto overflow-x-hidden whitespace-pre-wrap wrap-break-word rounded-md bg-elevated p-3 font-mono text-xs text-default"
        >{{ text }}</pre>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
          :label="copied ? 'Copied' : 'Copy'"
          size="xs"
          variant="soft"
          color="neutral"
          @click="onCopy"
        />
        <UButton
          label="Close"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="$emit('update:open', false)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, onBeforeUnmount } from 'vue'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  open: boolean
  title: string
  text: string
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

const copied = ref(false)
let resetTimeout: ReturnType<typeof setTimeout> | null = null

async function onCopy(): Promise<void> {
  const ok = await copyToClipboard(props.text)
  if (!ok) {
    notifyError({
      title: 'Could not copy text',
      description: 'Clipboard write failed. Select the text and copy with Ctrl+C instead.'
    })
    return
  }
  copied.value = true
  if (resetTimeout !== null) clearTimeout(resetTimeout)
  resetTimeout = setTimeout(() => {
    copied.value = false
    resetTimeout = null
  }, 2000)
}

onBeforeUnmount(() => {
  if (resetTimeout !== null) {
    clearTimeout(resetTimeout)
    resetTimeout = null
  }
})
</script>
