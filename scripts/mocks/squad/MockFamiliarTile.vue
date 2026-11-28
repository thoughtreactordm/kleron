<template>
  <!-- Same shape and signals as a SpaceTile: success dot while working, a warning
       count when it needs you. The avatar's own expression carries the rest. -->
  <UPopover
    mode="hover"
    :open-delay="250"
    :close-delay="150"
    :content="{ side: 'right', align: 'start', sideOffset: 6 }"
    :disabled="!peek"
  >
    <UChip
      :show="state === 'working' || state === 'needs'"
      :text="state === 'needs' ? count : undefined"
      :color="state === 'needs' ? 'warning' : 'success'"
      :size="state === 'needs' ? 'xl' : 'sm'"
      position="top-right"
      inset
      :ui="{ base: 'ring-0' }"
    >
      <UButton
        :aria-label="tooltip"
        color="neutral"
        :variant="selected ? 'soft' : 'ghost'"
        class="size-10 justify-center rounded-lg p-0"
        :class="(state === 'waiting' || state === 'paused') && 'opacity-50'"
      >
        <FamiliarAvatar
          :look="familiar.look"
          :expression="EXPRESSION[state]"
          :size="30"
          :badge="false"
        />
      </UButton>
    </UChip>
    <template #content>
      <div class="w-72">
        <MockFamiliarPeek
          :familiar="familiar"
          :data="peekData"
        />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import MockFamiliarPeek from './MockFamiliarPeek.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { EXPRESSION, type FamiliarState, type MockFamiliar, type PeekData } from './fixtures'

const props = withDefaults(
  defineProps<{
    familiar: MockFamiliar
    state: FamiliarState
    count?: number
    selected?: boolean
    detail?: string
    peek?: boolean
    peekData?: PeekData
  }>(),
  { count: 1, selected: false, detail: undefined, peek: true, peekData: undefined }
)

const tooltip = computed(() => {
  const what = {
    idle: 'idle',
    working: props.detail ?? 'working',
    needs: `needs you (${props.count})`,
    waiting: props.detail ?? 'waiting',
    done: 'just finished',
    paused: 'paused'
  }[props.state]
  return `${props.familiar.name} · ${what}`
})
</script>
