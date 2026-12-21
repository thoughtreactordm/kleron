<template>
  <!-- A spin-off says where it came from, and links back to that message (WS65-3). -->
  <div class="flex min-w-0 items-center gap-1.5 px-4 py-1.5">
    <UIcon
      name="i-tabler-layout-board-split"
      class="size-3.5 shrink-0 text-muted"
    />
    <span class="type-supporting shrink-0 text-muted">From</span>
    <UButton
      :label="parent.title"
      size="xs"
      variant="link"
      color="neutral"
      class="min-w-0 px-0"
      :ui="{ label: 'truncate' }"
      :disabled="parent.deleted"
      :aria-label="parent.deleted ? undefined : `Open ${parent.title} at the spun-off message`"
      @click="openParent(parent)"
    />
    <span
      v-if="parent.deleted"
      class="type-micro shrink-0 text-dimmed"
      >(deleted)</span
    >
  </div>
</template>

<script setup lang="ts">
import { useChatSpinOff } from '@renderer/composables/useChatSpinOff'

defineProps<{
  parent: { id: string; title: string; messageId: string | null; deleted: boolean }
}>()

const { openParent } = useChatSpinOff()
</script>
