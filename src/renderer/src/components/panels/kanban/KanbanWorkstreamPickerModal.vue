<template>
  <UModal
    open
    title="Copy workstream status summary"
    description="Choose a workstream to copy its markdown status summary."
    @update:open="(v) => !v && emit('close', null)"
  >
    <template #body>
      <div class="space-y-1">
        <UButton
          v-for="ws in workstreams"
          :key="ws.tag"
          variant="ghost"
          color="neutral"
          class="w-full justify-start"
          @click="emit('close', ws)"
        >
          <span class="flex min-w-0 flex-1 items-center gap-2 text-left">
            <UBadge
              :color="workstreamBadgeColor(ws.color)"
              variant="subtle"
              :label="ws.tag"
              class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium"
            />
            <UBadge
              v-if="ws.ticketKey"
              icon="i-lucide-ticket"
              color="neutral"
              variant="outline"
              :label="ws.ticketKey"
              class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-mono font-medium"
            />
            <span class="min-w-0 flex-1 truncate text-sm text-default">{{ ws.name }}</span>
          </span>
        </UButton>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="emit('close', null)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { Workstream } from '@shared/kanban'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'

defineProps<{
  workstreams: Workstream[]
}>()

const emit = defineEmits<{
  close: [workstream: Workstream | null]
}>()
</script>
