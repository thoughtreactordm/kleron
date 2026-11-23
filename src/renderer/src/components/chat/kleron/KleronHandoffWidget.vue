<template>
  <div class="flex items-center gap-1.5 px-1">
    <UIcon
      name="i-lucide-paw-print"
      class="size-3.5 shrink-0 text-primary"
    />
    <span class="type-supporting min-w-0 flex-1 truncate text-default">
      Filed <b>{{ cardLabel }}</b> into Agent To Do
    </span>
    <UTooltip
      v-if="badge"
      :text="badge.tooltip"
      :disabled="!badge.tooltip"
    >
      <UBadge
        :label="badge.label"
        :color="badge.color"
        :icon="badge.familiar ? undefined : badge.icon"
        variant="soft"
        size="sm"
        class="shrink-0"
        :ui="{ leadingIcon: badge.spin ? 'animate-spin' : undefined }"
      >
        <template
          v-if="badge.familiar"
          #leading
        >
          <FamiliarAvatar
            :look="squadLook(badge.familiar)"
            expression="idle"
            :size="16"
          />
        </template>
      </UBadge>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
/**
 * `squad_file_card` (WS37-7, spec-familiar-squad R32): a hand-off in the job
 * chat, as one compact line. "Filed WS9-8 · … into Agent To Do", with where
 * routing sent it, read live from the board's squad views.
 */
import { computed } from 'vue'
import type { SquadFamiliarRef } from '@shared/familiar/squad'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadChip, squadLook } from '@renderer/composables/useSquadCard'
import { useSquadBoardStore } from '@renderer/stores/squadBoard'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'handoff' }>
}>()

const board = useSquadBoardStore()
board.ensureLoaded()

const cardLabel = computed(() =>
  props.spec.ref ? `${props.spec.ref} · ${props.spec.title}` : props.spec.title
)

const badge = computed<{
  label: string
  color: 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info'
  icon?: string
  spin?: boolean
  tooltip?: string
  familiar?: SquadFamiliarRef
} | null>(() => {
  const view = board.viewFor(props.spec.taskId)
  // Once a Familiar holds it, the line says who: the board's chip has the rest.
  if (view?.familiar) {
    return {
      label: `Routed to ${view.familiar.name}`,
      color: 'neutral',
      tooltip: view.route?.reason,
      familiar: view.familiar
    }
  }
  const chip = squadChip(view)
  return chip ? { ...chip, familiar: undefined } : null
})
</script>
