<template>
  <!-- A · Tuning strip: today's picker, plus effort/mode pinned under the list.
       While open, the trigger becomes a tab joined to the sheet (useTabJoin +
       TabJoinSeam, as PanelTabAdd and the Hub peeks do). -->
  <UPopover
    v-model:open="open"
    :modal="false"
    :content="{ align: 'start', side: 'top', sideOffset: TAB_JOIN_GAP }"
    :ui="{ content: contentClass }"
  >
    <UnifiedTrigger
      ref="trigger"
      :class="triggerClass"
    />
    <template #content>
      <TabJoinSeam :join="join" />
      <div
        class="flex h-[min(30rem,var(--reka-popover-content-available-height,30rem))] flex-col overflow-hidden rounded-[inherit]"
      >
        <ModelList />
        <div class="shrink-0 border-t border-default bg-elevated/40 px-3 py-2.5">
          <TuneStrip />
        </div>
        <div
          class="flex shrink-0 items-center justify-between gap-2 border-t border-default px-3 py-1.5 text-[11px] leading-none text-dimmed"
        >
          <span class="truncate">Effort and context are remembered per model</span>
          <span class="flex shrink-0 items-center gap-1">
            <UKbd value="arrowup" /><UKbd value="arrowdown" /><span>model</span>
            <UKbd value="tab" /><span>effort · mode</span>
          </span>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import TabJoinSeam from '@renderer/components/layout/TabJoinSeam.vue'
import { TAB_JOIN_GAP, useTabJoin } from '@renderer/composables/useTabJoin'
import ModelList from './ModelList.vue'
import TuneStrip from './TuneStrip.vue'
import UnifiedTrigger from './UnifiedTrigger.vue'

const open = defineModel<boolean>('open', { default: false })
const trigger = ref<{ $el: HTMLElement } | null>(null)
const { join, sheetCornerClass, triggerClass } = useTabJoin(
  () => open.value,
  () => trigger.value?.$el,
  () => 'top'
)
const contentClass = computed(
  () => `relative w-[min(34rem,calc(100vw-2rem))] p-0 ${sheetCornerClass.value}`
)
</script>
