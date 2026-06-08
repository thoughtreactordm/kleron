<template>
  <!-- Rich widget: trigger + popover flyout -->
  <UPopover
    v-if="widget.manifest.type === 'rich'"
    v-model:open="isOpen"
    :content="{ side: 'top', align: 'end', sideOffset: 8 }"
  >
    <UTooltip :text="tooltipText">
      <button
        class="flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-default cursor-pointer"
        :title="tooltipText"
      >
        <UIcon
          :name="widget.manifest.icon"
          class="size-3.5 shrink-0"
        />
        <span
          v-if="triggerLabel"
          class="max-w-[120px] truncate"
        >
          {{ triggerLabel }}
        </span>
        <span
          v-if="showBadge"
          class="ml-0.5 inline-flex min-w-[14px] items-center justify-center rounded-full px-1 text-[10px] font-medium leading-[14px]"
          :class="badgeColorClass"
        >
          {{ badgeValue }}
        </span>
        <span
          v-if="shouldPulse"
          class="absolute size-2 rounded-full bg-primary animate-ping"
        />
      </button>
    </UTooltip>

    <template #content>
      <div
        class="overflow-hidden"
        :style="flyoutStyle"
      >
        <component
          :is="widget.flyoutComponent"
          v-if="widget.flyoutComponent"
          :widget-data="widget.data"
          @close="isOpen = false"
        />
        <div
          v-else
          ref="externalFlyoutContainer"
          class="h-full w-full"
        />
      </div>
    </template>
  </UPopover>

  <!-- Thin widget: trigger only -->
  <UTooltip
    v-else
    :text="tooltipText"
  >
    <button
      class="relative flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-default cursor-pointer"
      :title="tooltipText"
      @click="handleAction"
    >
      <UIcon
        :name="widget.manifest.icon"
        class="size-3.5 shrink-0"
      />
      <span
        v-if="triggerLabel"
        class="max-w-[120px] truncate"
      >
        {{ triggerLabel }}
      </span>
      <span
        v-if="showBadge"
        class="ml-0.5 inline-flex min-w-[14px] items-center justify-center rounded-full px-1 text-[10px] font-medium leading-[14px]"
        :class="badgeColorClass"
      >
        {{ badgeValue }}
      </span>
      <span
        v-if="shouldPulse"
        class="absolute right-0 top-0 size-1.5 rounded-full bg-primary animate-ping"
      />
    </button>
  </UTooltip>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue'
import { evaluateRule } from '@shared/widgets'
import type { WidgetInstance } from '@renderer/stores/widgets'
import { useWidgetStore } from '@renderer/stores/widgets'

const widgetStore = useWidgetStore()

const props = defineProps<{
  widget: WidgetInstance
}>()

const isOpen = ref(false)
const externalFlyoutContainer = ref<HTMLElement>()

watch(isOpen, async (open) => {
  if (props.widget.source !== 'external' || props.widget.manifest.type !== 'rich') return
  const iframe = widgetStore.getIframe(props.widget.manifest.id)
  if (!iframe) return

  if (open) {
    await nextTick()
    if (externalFlyoutContainer.value && !externalFlyoutContainer.value.contains(iframe)) {
      externalFlyoutContainer.value.appendChild(iframe)
    }
  }
})

const triggerLabel = computed(() => {
  const cfg = props.widget.manifest.trigger.label
  if (!cfg) return null
  if (typeof cfg === 'string') return cfg
  return (props.widget.data[cfg.bind] as string) ?? null
})

const badgeValue = computed(() => {
  const badge = props.widget.manifest.trigger.badge
  if (!badge) return null
  return props.widget.data[badge.bind] ?? null
})

const showBadge = computed(() => {
  const badge = props.widget.manifest.trigger.badge
  if (!badge || badgeValue.value == null) return false
  if (badge.hideWhenZero && (badgeValue.value === 0 || badgeValue.value === '0')) return false
  return true
})

const badgeColorClass = computed(() => {
  const badge = props.widget.manifest.trigger.badge
  if (!badge?.color) return 'bg-neutral-700 text-neutral-200'

  if (badge.color.rules) {
    for (const rule of badge.color.rules) {
      if (evaluateRule(props.widget.data, rule.when)) {
        return colorToClass(rule.color)
      }
    }
  }
  return colorToClass(badge.color.default)
})

function colorToClass(color: string): string {
  const map: Record<string, string> = {
    red: 'bg-red-600 text-white',
    blue: 'bg-blue-600 text-white',
    green: 'bg-green-600 text-white',
    yellow: 'bg-yellow-600 text-black',
    orange: 'bg-orange-600 text-white',
    neutral: 'bg-neutral-700 text-neutral-200',
    primary: 'bg-primary text-primary-foreground'
  }
  return map[color] ?? map.neutral
}

const tooltipText = computed(() => {
  const tt = props.widget.manifest.trigger.tooltip
  if (!tt) return props.widget.manifest.name
  if ('static' in tt) return tt.static
  return (props.widget.data[tt.bind] as string) ?? props.widget.manifest.name
})

const shouldPulse = computed(() => {
  const pulse = props.widget.manifest.trigger.pulse
  if (!pulse) return false
  return !!props.widget.data[pulse.bind]
})

const flyoutStyle = computed(() => {
  const flyout = props.widget.manifest.flyout
  return {
    width: `${flyout?.width ?? 280}px`,
    height: flyout?.height ? `${flyout.height}px` : 'auto',
    maxHeight: '400px'
  }
})

function handleAction(): void {
  // Thin widgets can define an action on click
  // For now this is a no-op — the bridge command system would handle this for plugins
}
</script>
