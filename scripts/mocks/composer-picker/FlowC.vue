<template>
  <!-- C · Summary menu: a UDropdownMenu with submenus. "Change model…" opens the full
       picker anchored to the same trigger. -->
  <span
    ref="anchor"
    class="inline-flex min-w-0"
  >
    <UDropdownMenu
      v-model:open="open"
      :items="items"
      :modal="false"
      :content="{ align: 'start', side: 'top', sideOffset: 4 }"
      :ui="{ content: 'w-64' }"
    >
      <UnifiedTrigger />
      <template #current-trailing="{ item }">
        <span class="ms-auto flex items-center gap-1 text-xs text-muted">
          {{ item.current }}
          <UIcon
            :name="state.streaming && item.lockable ? 'i-tabler-lock' : 'i-tabler-chevron-right'"
            class="size-4 shrink-0 text-dimmed"
          />
        </span>
      </template>
    </UDropdownMenu>
  </span>
  <UPopover
    v-model:open="pickerOpen"
    :reference="anchor ?? undefined"
    :modal="false"
    :content="{ align: 'start', side: 'top', sideOffset: 4 }"
    :ui="{ content: 'w-[min(34rem,calc(100vw-2rem))] p-0 overflow-hidden' }"
  >
    <template #content>
      <div class="flex h-[min(25rem,var(--reka-popover-content-available-height,25rem))] flex-col">
        <div class="flex shrink-0 items-center gap-1 border-b border-default px-1 py-1">
          <UButton
            icon="i-tabler-arrow-left"
            variant="ghost"
            color="neutral"
            size="xs"
            aria-label="Back to summary"
            @click="back"
          />
          <span class="text-xs text-muted">Model</span>
        </div>
        <ModelList @picked="back" />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import ModelList from './ModelList.vue'
import UnifiedTrigger from './UnifiedTrigger.vue'
import {
  CTX_STEPS,
  EFFORT_HINT,
  EFFORT_LABEL,
  MODELS,
  MODES,
  brandOf,
  ctxLabel,
  effort,
  mode,
  model,
  pickModel,
  state,
  type Mode
} from './fixtures'

const open = defineModel<boolean>('open', { default: false })
const pickerOpen = ref(false)
const anchor = ref<HTMLElement | null>(null)

async function openPicker(): Promise<void> {
  open.value = false
  await nextTick()
  pickerOpen.value = true
}
async function back(): Promise<void> {
  pickerOpen.value = false
  await nextTick()
  open.value = true
}

const items = computed<DropdownMenuItem[][]>(() => {
  const m = model.value
  const recents = state.recent
    .map((id) => MODELS.find((x) => x.id === id)!)
    .filter((r) => r.id !== m.id)
    .map((r) => ({
      label: r.label,
      icon: brandOf(r.brand).icon,
      disabled: state.streaming,
      onSelect: () => pickModel(r.id)
    }))
  const tune: DropdownMenuItem[] = []
  if (m.effort) {
    tune.push({
      label: 'Effort',
      icon: 'i-tabler-brain',
      slot: 'current' as const,
      current: EFFORT_LABEL[effort.value],
      lockable: true,
      disabled: state.streaming,
      children: [...m.effort].reverse().map((e) => ({
        label: EFFORT_LABEL[e],
        description: EFFORT_HINT[e],
        type: 'checkbox' as const,
        checked: effort.value === e,
        onUpdateChecked: () => (effort.value = e)
      }))
    })
  }
  if (m.ctx) {
    tune.push({
      label: 'Context',
      icon: 'i-tabler-brain-circuit',
      slot: 'current' as const,
      current: ctxLabel(CTX_STEPS[state.ctx]),
      lockable: true,
      disabled: state.streaming,
      children: CTX_STEPS.map((v, i) => ({
        label: `${ctxLabel(v)} tokens`,
        type: 'checkbox' as const,
        checked: state.ctx === i,
        onUpdateChecked: () => (state.ctx = i)
      }))
    })
  }
  tune.push({
    label: 'Mode',
    icon: MODES[mode.value].icon,
    color: mode.value === 'default' ? undefined : MODES[mode.value].color,
    slot: 'current' as const,
    current: MODES[mode.value].label,
    children: (Object.keys(MODES) as Mode[]).map((x) => ({
      label: MODES[x].label,
      icon: MODES[x].icon,
      description: m.modes.includes(x) ? MODES[x].hint : `Not available for ${m.label}`,
      disabled: !m.modes.includes(x),
      type: 'checkbox' as const,
      checked: mode.value === x,
      onUpdateChecked: () => (mode.value = x)
    }))
  })
  return [
    [
      {
        label: m.label,
        icon: brandOf(m.brand).icon,
        slot: 'current' as const,
        current: 'Change…',
        lockable: true,
        disabled: state.streaming,
        onSelect: (e: Event) => {
          e.preventDefault()
          void openPicker()
        }
      },
      ...(recents.length ? [{ type: 'label' as const, label: 'Recent' }] : []),
      ...recents
    ],
    tune
  ]
})
</script>
