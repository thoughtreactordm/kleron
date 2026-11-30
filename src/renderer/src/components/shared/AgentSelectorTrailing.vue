<template>
  <!-- Hover-only hints. UTooltip binds focus listeners to its trigger, which
       puts a bare <svg> in Chromium's tab order, so each icon opts out with
       tabindex -1: Tab stays on the palette, not on every row's glyphs. -->
  <div
    v-if="visible"
    class="flex items-center gap-1 ms-auto shrink-0"
  >
    <UTooltip
      v-for="badge in meta?.badges ?? []"
      :key="badge.key"
      :text="badge.tooltip"
    >
      <UIcon
        :name="badge.icon"
        tabindex="-1"
        class="size-3.5 text-muted"
      />
    </UTooltip>
    <UTooltip
      v-if="meta?.metered"
      text="Raw usage — not included in your subscription allotment"
    >
      <UIcon
        name="i-lucide-badge-dollar-sign"
        tabindex="-1"
        class="size-3.5 text-warning shrink-0"
      />
    </UTooltip>
    <UTooltip
      v-if="meta?.healthHint"
      :text="meta.healthHint"
    >
      <UIcon
        name="i-lucide-triangle-alert"
        tabindex="-1"
        class="size-3.5 text-warning shrink-0"
      />
    </UTooltip>
    <UTooltip
      v-else-if="meta && !meta.available"
      :text="meta.unavailableHint ?? 'Not installed'"
    >
      <UIcon
        name="i-lucide-triangle-alert"
        tabindex="-1"
        class="size-3.5 text-warning shrink-0"
      />
    </UTooltip>
    <UIcon
      v-else-if="selected"
      name="i-lucide-check"
      class="size-3.5 text-primary shrink-0"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

export interface AgentSelectorBadge {
  key: string
  icon: string
  tooltip: string
}

export interface AgentSelectorTrailingMeta {
  badges: AgentSelectorBadge[]
  metered: boolean
  available: boolean
  unavailableHint?: string
  /**
   * Non-blocking degraded-health hint (e.g. Antigravity discovery falling back
   * to a seed catalog, or a version gate). Unlike `unavailableHint` this does
   * NOT imply `available: false` — the agent may still work, it's just
   * unverified. It takes the trailing icon slot instead of the selected
   * checkmark when both would otherwise apply; selection is still visible via
   * the row's own `active` highlighting in the command palette.
   */
  healthHint?: string
}

const props = defineProps<{
  meta?: AgentSelectorTrailingMeta
  selected?: boolean
}>()

const visible = computed(() => {
  const meta = props.meta
  if (!meta) return false
  return (
    meta.badges.length > 0 ||
    meta.metered ||
    !meta.available ||
    !!meta.healthHint ||
    !!props.selected
  )
})
</script>
