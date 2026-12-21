<template>
  <!-- U13: a tile click opens this, anchored to the tile, so you stay in your space -->
  <div
    class="flex h-[34rem] w-[26rem] flex-col overflow-hidden rounded-xl border border-default bg-default shadow-xl"
  >
    <header class="flex items-center gap-2.5 border-b border-default px-3 py-2">
      <FamiliarAvatar
        :look="familiar.look"
        :expression="expression"
        :size="30"
        :badge="false"
      />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2">
          <span class="text-sm font-semibold text-highlighted">{{ familiar.name }}</span>
          <UBadge
            :label="status"
            :color="statusColor"
            variant="soft"
            size="sm"
          />
        </div>
        <div class="type-micro truncate text-muted">
          {{ familiar.domain }} · {{ familiar.outcome }}
        </div>
      </div>
      <UTooltip
        v-for="a in actions"
        :key="a.label"
        :text="a.label"
      >
        <UButton
          :icon="a.icon"
          :aria-label="a.label"
          size="xs"
          color="neutral"
          variant="ghost"
        />
      </UTooltip>
    </header>
    <div class="flex flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-3">
      <slot />
    </div>
    <div class="border-t border-default p-2.5">
      <UInput
        :placeholder="`Message ${familiar.name}…`"
        size="sm"
        class="w-full"
      >
        <template #trailing>
          <UButton
            icon="i-tabler-arrow-up"
            size="xs"
            aria-label="Send"
          />
        </template>
      </UInput>
    </div>
  </div>
</template>

<script setup lang="ts">
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import type { MockFamiliar } from '../squad/fixtures'

withDefaults(
  defineProps<{
    familiar: MockFamiliar
    status: string
    statusColor?: string
    expression?: FamiliarExpression
  }>(),
  { statusColor: 'neutral', expression: 'idle' }
)

const actions = [
  { label: 'Pause', icon: 'i-tabler-player-pause' },
  { label: 'Domain file', icon: 'i-tabler-file-pencil' },
  { label: 'Open thread in the Hub', icon: 'i-tabler-arrows-maximize' }
]
</script>
