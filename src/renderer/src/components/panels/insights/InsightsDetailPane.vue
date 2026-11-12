<template>
  <!-- The selected row's detail, docked under a tab's list. Its header is a
       PanelHeader like the tab's own, so the two rows read as one system. -->
  <section class="flex max-h-[50%] shrink-0 flex-col overflow-hidden border-t border-default">
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <slot name="title" />
      </div>
      <template #actions>
        <slot name="actions" />
        <UTooltip text="Close">
          <UButton
            icon="i-lucide-x"
            size="xs"
            variant="ghost"
            color="neutral"
            aria-label="Close details"
            @click="emit('close')"
          />
        </UTooltip>
      </template>
    </PanelHeader>
    <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
      <slot />
    </div>
  </section>
</template>

<script setup lang="ts">
import PanelHeader from '../_shared/PanelHeader.vue'

const emit = defineEmits<{ close: [] }>()
</script>
