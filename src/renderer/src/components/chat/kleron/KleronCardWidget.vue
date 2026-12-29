<template>
  <!-- The header above carries the title. -->
  <dl class="grid grid-cols-[4.5rem_1fr] items-center gap-y-1 px-1 py-0.5 text-xs text-default">
    <template v-if="columns.length">
      <dt class="text-muted">Status</dt>
      <dd><KleronCardColumns :columns="columns" /></dd>
    </template>
    <template v-if="priority !== 'none'">
      <dt class="text-muted">Priority</dt>
      <dd class="inline-flex items-center gap-1 capitalize">
        <UIcon
          :name="kanbanPriorityIcon(priority)"
          class="size-3.5 shrink-0"
          :class="kanbanPriorityColor(priority)"
        />
        {{ priority }}
      </dd>
    </template>
    <template v-if="live?.blocked">
      <dt class="text-muted">Blocked</dt>
      <dd class="text-error">{{ live.blockedReason || 'Yes' }}</dd>
    </template>
    <template v-if="checkRun">
      <dt class="text-muted">Checks</dt>
      <dd>
        <CheckRunChip
          :run="checkRun"
          size="xs"
        />
      </dd>
    </template>
  </dl>
</template>

<script setup lang="ts">
import { kanbanPriorityColor, kanbanPriorityIcon } from '@renderer/utils/kanbanMeta'
import { useKleronCard, type KleronCardSpec } from '@renderer/composables/useKleronCard'
import CheckRunChip from '@renderer/components/shared/CheckRunChip.vue'
import KleronCardColumns from './KleronCardColumns.vue'

const props = defineProps<{
  spec: KleronCardSpec
}>()

const { live, priority, checkRun, columns } = useKleronCard(() => props.spec)
</script>
