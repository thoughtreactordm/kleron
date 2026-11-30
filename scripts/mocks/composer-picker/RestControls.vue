<template>
  <!-- The controls that stay in the bar: cwd, FAFO, Fresh (markup from ComposerControlsCluster). -->
  <div
    class="flex gap-1"
    :class="stacked ? 'flex-col items-stretch' : 'items-center'"
  >
    <UTooltip text="Working directory — the agent runs here.">
      <UButton
        icon="i-lucide-folder-git-2"
        :label="iconOnly ? undefined : 'kleron'"
        :trailing-icon="iconOnly ? undefined : 'i-lucide-chevron-down'"
        variant="ghost"
        color="neutral"
        size="xs"
        :block="stacked"
        :ui="stacked ? { base: 'justify-start' } : undefined"
      />
    </UTooltip>
    <UTooltip
      v-for="t in toggles"
      :key="t.label"
      :text="t.tooltip"
    >
      <div
        class="flex items-center gap-1.5 rounded-md px-2 py-0.5 ring-1 ring-transparent"
        :class="stacked ? 'justify-between' : ''"
      >
        <UIcon
          :name="t.icon"
          class="size-3.5 text-muted"
        />
        <span
          v-if="!iconOnly"
          class="text-xs leading-none text-muted select-none"
          >{{ t.label }}</span
        >
        <USwitch
          :color="t.color"
          size="xs"
          :aria-label="`Toggle ${t.label}`"
        />
      </div>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
defineProps<{ stacked?: boolean; iconOnly?: boolean }>()
const toggles = [
  {
    label: 'FAFO',
    icon: 'i-lucide-bomb',
    color: 'error' as const,
    tooltip: 'FAFO — run without a worktree on the current branch.'
  },
  {
    label: 'Fresh',
    icon: 'i-lucide-sparkles',
    color: 'primary' as const,
    tooltip: 'Fresh Mode — start a new conversation with every send.'
  }
]
</script>
