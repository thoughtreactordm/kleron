<template>
  <!-- KanbanCard's comfortable density, with its Familiar assignee chip reused for the squad. -->
  <UCard
    variant="subtle"
    :ui="{ body: 'relative px-2.5! py-2.5!', header: 'p-0!', footer: 'p-0!' }"
    class="group shrink-0 cursor-pointer select-none transition hover:bg-elevated"
    :class="dim && 'opacity-60'"
  >
    <div class="mb-1.5 flex items-center gap-1 pr-6">
      <UBadge
        :color="wsColor"
        variant="subtle"
        :label="ws"
        class="max-w-full rounded-sm px-1.5 py-0.5 text-xs font-medium"
      />
    </div>
    <span class="type-item-title block min-w-0 break-words leading-snug text-default">{{
      title
    }}</span>
    <!-- Hand-off provenance: which Familiar filed it, from which job -->
    <div
      v-if="from"
      class="type-micro mt-1 flex items-center gap-1 text-muted"
    >
      <FamiliarAvatar
        :look="from.familiar.look"
        expression="idle"
        :size="14"
      />
      <span class="truncate">Filed by {{ from.familiar.name }} · {{ from.job }}</span>
    </div>

    <div
      v-if="familiar || chip"
      class="mt-1.5 flex"
    >
      <UTooltip
        :text="reason ?? ''"
        :disabled="!reason"
      >
        <UBadge
          :label="chip"
          :color="chipColor"
          variant="soft"
          size="sm"
          class="max-w-full"
          :ui="{ label: 'truncate' }"
          :icon="familiar ? undefined : chipIcon"
        >
          <template
            v-if="familiar"
            #leading
          >
            <FamiliarAvatar
              :look="familiar.look"
              :expression="EXPRESSION[state]"
              :size="16"
            />
          </template>
        </UBadge>
      </UTooltip>
    </div>

    <div class="mt-2 flex flex-wrap items-center gap-1">
      <UIcon
        :name="kanbanPriorityIcon(priority)"
        :class="['mt-px size-3.5 shrink-0', kanbanPriorityColor(priority)]"
      />
      <UBadge
        v-for="label in labels"
        :key="label"
        :label="label"
        color="neutral"
        variant="outline"
        size="sm"
      />
    </div>
  </UCard>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { kanbanPriorityColor, kanbanPriorityIcon } from '@renderer/utils/kanbanMeta'
import { EXPRESSION, type FamiliarState, type MockFamiliar } from './fixtures'

withDefaults(
  defineProps<{
    ws: string
    wsColor?: string
    title: string
    priority?: string
    labels?: string[]
    familiar?: MockFamiliar
    state?: FamiliarState
    chip?: string
    chipColor?: string
    chipIcon?: string
    reason?: string
    dim?: boolean
    from?: { familiar: MockFamiliar; job: string }
  }>(),
  {
    wsColor: 'sky',
    priority: 'medium',
    labels: () => [],
    familiar: undefined,
    state: 'idle',
    chip: undefined,
    chipColor: 'neutral',
    chipIcon: undefined,
    reason: undefined,
    dim: false,
    from: undefined
  }
)
</script>
