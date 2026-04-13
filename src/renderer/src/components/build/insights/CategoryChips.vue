<template>
  <div class="flex items-center gap-1.5">
    <button
      v-for="chip in chips"
      :key="chip.category"
      class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition-colors"
      :class="
        isActive(chip.category)
          ? 'border-primary/40 bg-primary/10 text-primary'
          : 'border-default bg-transparent text-dimmed hover:text-muted'
      "
      @click="$emit('toggle', chip.category)"
    >
      <UIcon :name="chip.icon" class="size-3" />
      <span>{{ chip.label }}</span>
      <UBadge
        v-if="counts[chip.category] > 0"
        :color="isActive(chip.category) ? 'primary' : 'neutral'"
        variant="subtle"
        size="xs"
        class="ml-0.5"
      >
        {{ formatCount(counts[chip.category]) }}
      </UBadge>
    </button>
  </div>
</template>

<script setup lang="ts">
import type { InsightCategory } from '@shared/builder/insights'

const props = defineProps<{
  activeCategories: Set<InsightCategory>
  counts: Record<InsightCategory, number>
}>()

defineEmits<{
  toggle: [category: InsightCategory]
}>()

const chips = [
  { category: 'error' as const, label: 'Errors', icon: 'i-lucide-circle-x' },
  { category: 'network' as const, label: 'Network', icon: 'i-lucide-globe' },
  { category: 'console' as const, label: 'Console', icon: 'i-lucide-terminal' },
  { category: 'a11y' as const, label: 'A11y', icon: 'i-lucide-accessibility' }
]

function isActive(category: InsightCategory): boolean {
  // All-off treated as all-on (spec requirement)
  if (props.activeCategories.size === 0) return true
  return props.activeCategories.has(category)
}

function formatCount(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}
</script>
