<template>
  <!-- The right-click `menu` wraps the whole trigger from outside, on a real
       element. Nested between UPopover/UTooltip and the button it broke them:
       UContextMenu renders a fragment and doesn't forward $attrs, so the
       popover's click handler and the tooltip's hover handlers were dropped. -->
  <UContextMenu
    :items="menuItems"
    :disabled="menuItems.length === 0"
  >
    <span class="inline-flex">
      <!-- Rich widget: trigger + popover flyout -->
      <UPopover
        v-if="widget.manifest.type === 'rich'"
        :open="isOpen"
        :content="{ side: 'top', align: 'end', sideOffset: 8 }"
        @update:open="onOpenChange"
      >
        <UTooltip :text="tooltipText">
          <button
            class="relative flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-default cursor-pointer"
            :aria-label="triggerAriaLabel"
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
              class="ml-0.5 inline-flex min-w-[14px] items-center justify-center rounded-full px-1 type-micro leading-[14px]"
              :class="badgeColorClass"
            >
              {{ badgeValue }}
            </span>
            <span
              v-if="shouldPulse"
              class="absolute right-0 top-0 size-1.5 rounded-full bg-primary forced-color-adjust-none motion-safe:animate-ping"
              aria-hidden="true"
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
            <WidgetIframeHost
              v-else
              :widget-id="widget.manifest.id"
            />
          </div>
        </template>
      </UPopover>

      <!-- Thin widget: trigger only; a click runs the manifest `action` -->
      <UTooltip
        v-else
        :text="tooltipText"
      >
        <button
          class="relative flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-elevated hover:text-default"
          :aria-label="triggerAriaLabel"
          :class="{ 'cursor-pointer': widget.manifest.action }"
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
            class="ml-0.5 inline-flex min-w-[14px] items-center justify-center rounded-full px-1 type-micro leading-[14px]"
            :class="badgeColorClass"
          >
            {{ badgeValue }}
          </span>
          <span
            v-if="shouldPulse"
            class="absolute right-0 top-0 size-1.5 rounded-full bg-primary forced-color-adjust-none motion-safe:animate-ping"
            aria-hidden="true"
          />
        </button>
      </UTooltip>
    </span>
  </UContextMenu>

  <!-- A `menu` item with `confirm: true` asks before its command is sent -->
  <UModal
    :open="!!pendingItem"
    :title="`${pendingItem?.label ?? ''}?`"
    :description="`Run “${pendingItem?.label ?? ''}” in ${widget.manifest.name}.`"
    @update:open="(open) => !open && (pendingItem = null)"
  >
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="pendingItem = null"
        />
        <UButton
          :label="pendingItem?.label"
          @click="confirmPending"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { evaluateRule, type WidgetMenuItem } from '@shared/widgets'
import { widgetPanelId } from '@shared/panelId'
import { useWidgetStore, type WidgetInstance } from '@renderer/stores/widgets'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import WidgetIframeHost from './WidgetIframeHost.vue'

const props = defineProps<{
  widget: WidgetInstance
}>()

const layout = useLayoutStore()
const widgetStore = useWidgetStore()
const isOpen = ref(false)

// A widget has one live surface at a time (one iframe, one JS heap). While its
// panel is open, the gadget brings that panel forward instead of opening a
// flyout that would take the widget out of it.
function onOpenChange(open: boolean): void {
  const id = props.widget.manifest.id
  if (open && layout.isPanelOpen(widgetPanelId(id))) {
    layout.openWidgetPanel(id)
    return
  }
  isOpen.value = open
}

// Manifest commands go to the widget's `kleron.onCommand` handlers, so only an
// external widget (one with an iframe) has a menu.
const menuItems = computed<ContextMenuItem[]>(() => {
  if (props.widget.source !== 'external') return []
  return (props.widget.manifest.menu ?? []).map((item) =>
    item.separator
      ? { type: 'separator' as const }
      : { label: item.label, onSelect: () => runMenuItem(item) }
  )
})

const pendingItem = ref<WidgetMenuItem | null>(null)

function runMenuItem(item: WidgetMenuItem): void {
  if (item.confirm) pendingItem.value = item
  else if (item.command) widgetStore.sendCommand(props.widget.manifest.id, item.command)
}

function confirmPending(): void {
  const item = pendingItem.value
  pendingItem.value = null
  if (item?.command) widgetStore.sendCommand(props.widget.manifest.id, item.command)
}

function handleAction(): void {
  const action = props.widget.manifest.action
  if (!action || props.widget.source !== 'external') return
  if (action.type === 'bridge-command' && action.command) {
    widgetStore.sendCommand(props.widget.manifest.id, action.command)
  } else if (action.type === 'shell-open' && action.url) {
    const url = action.url
    window.api
      .widgetsOpenExternal(url)
      .catch((error) => notifyError({ title: `Could not open ${url}`, error }))
  }
}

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

// The first rule whose `when` matches picks the color; otherwise `default`.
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
    primary: 'bg-primary text-inverted'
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

// The trigger's accessible name: the tooltip text, any visible label and badge,
// and the pulse dot, which otherwise says "new" by colour and motion alone.
const triggerAriaLabel = computed(() =>
  [
    tooltipText.value,
    triggerLabel.value !== tooltipText.value ? triggerLabel.value : null,
    showBadge.value ? String(badgeValue.value) : null,
    shouldPulse.value ? 'has updates' : null
  ]
    .filter(Boolean)
    .join(', ')
)

// An explicit `flyout.height` is honored; an automatic one stops at 400px.
const flyoutStyle = computed(() => {
  const flyout = props.widget.manifest.flyout
  return {
    width: `${flyout?.width ?? 280}px`,
    height: flyout?.height ? `${flyout.height}px` : 'auto',
    maxHeight: flyout?.height ? undefined : '400px'
  }
})
</script>
