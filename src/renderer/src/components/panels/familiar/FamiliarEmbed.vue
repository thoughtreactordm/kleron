<template>
  <div
    :class="[
      'mt-1.5 max-w-xl overflow-hidden rounded-lg ring',
      ask ? 'bg-warning/5 ring-warning/35' : 'bg-elevated/50 ring-default'
    ]"
  >
    <div class="flex items-center gap-2 px-3 pt-2.5">
      <!-- The workstream badge, as the kanban card shows it -->
      <UBadge
        v-if="tag"
        :label="tag"
        :color="workstreamBadgeColor(kanban.workstreamByTag(tag)?.color)"
        variant="subtle"
        class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium"
      />
      <span class="min-w-0 flex-1 truncate text-sm font-semibold text-highlighted">{{
        title
      }}</span>
      <UBadge
        v-if="status"
        :label="status.label"
        :icon="status.icon"
        :color="status.color"
        variant="subtle"
        size="sm"
        class="shrink-0 rounded-full"
        :ui="{ leadingIcon: status.icon === SPINNER ? 'animate-spin' : '' }"
      />
    </div>
    <div class="space-y-2 px-3 pt-1.5 pb-2.5 text-sm">
      <slot />
    </div>
    <div
      v-if="$slots.footer"
      class="flex flex-wrap items-center gap-1.5 border-t border-default px-3 py-2"
    >
      <slot name="footer" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * What a Familiar message is about, as a rich embed under it: the run, chain
 * episode, PR, brief or approval, with its workstream label, status, the
 * facts that matter at a glance, and your replies in the footer.
 */
import { useKanbanStore } from '@renderer/stores/kanban'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'
import type { BadgeColor } from './familiarFormat'

defineProps<{
  title: string
  /** A workstream tag (`WS31`), in its board colour. */
  tag?: string
  status?: { label: string; color: BadgeColor; icon?: string }
  /** Waits on you. */
  ask?: boolean
}>()

const SPINNER = 'i-lucide-loader-circle'

const kanban = useKanbanStore()
</script>
