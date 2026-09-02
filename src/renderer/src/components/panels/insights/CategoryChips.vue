<template>
  <div class="flex items-center gap-1 flex-wrap">
    <button
      v-for="category in categories"
      :key="category.id"
      class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium border transition-colors cursor-pointer select-none"
      :class="categoryButtonClass(category.id)"
      @click="feedStore.toggleCategory(category.id)"
    >
      <UIcon
        :name="category.icon"
        class="size-3 shrink-0"
      />
      <span>{{ category.label }}</span>
      <span
        class="inline-flex items-center justify-center min-w-[16px] h-4 px-0.5 rounded-full type-micro"
        :class="categoryCountClass(category.id)"
      >
        {{ feedStore.categoryCounts[category.id] }}
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import type { InsightCategory } from '@shared/preview/insights'

const feedStore = useInsightsFeedStore()

interface CategoryDef {
  id: InsightCategory
  label: string
  icon: string
}

const categories: CategoryDef[] = [
  { id: 'error', label: 'Errors', icon: 'i-lucide-circle-x' },
  { id: 'network', label: 'Network', icon: 'i-lucide-globe' },
  { id: 'console', label: 'Console', icon: 'i-lucide-terminal' },
  { id: 'a11y', label: 'A11y', icon: 'i-lucide-accessibility' }
]

const activeSet = computed(() => feedStore.activeCategories)

function isActive(id: InsightCategory): boolean {
  // All-off treated as all-on per store spec
  if (activeSet.value.size === 0) return true
  return activeSet.value.has(id)
}

function categoryButtonClass(id: InsightCategory): string {
  const active = isActive(id)
  const colorMap: Record<InsightCategory, { active: string; inactive: string }> = {
    error: {
      active: 'bg-red-500/15 text-red-400 border-red-500/40 hover:bg-red-500/25',
      inactive: 'bg-transparent text-muted border-default hover:border-accented hover:text-toned'
    },
    network: {
      active: 'bg-blue-500/15 text-blue-400 border-blue-500/40 hover:bg-blue-500/25',
      inactive: 'bg-transparent text-muted border-default hover:border-accented hover:text-toned'
    },
    console: {
      active: 'bg-amber-500/15 text-amber-400 border-amber-500/40 hover:bg-amber-500/25',
      inactive: 'bg-transparent text-muted border-default hover:border-accented hover:text-toned'
    },
    a11y: {
      active: 'bg-purple-500/15 text-purple-400 border-purple-500/40 hover:bg-purple-500/25',
      inactive: 'bg-transparent text-muted border-default hover:border-accented hover:text-toned'
    }
  }
  return active ? colorMap[id].active : colorMap[id].inactive
}

function categoryCountClass(id: InsightCategory): string {
  const active = isActive(id)
  const colorMap: Record<InsightCategory, { active: string; inactive: string }> = {
    error: {
      active: 'bg-red-500/20 text-red-300',
      inactive: 'bg-accented text-muted'
    },
    network: {
      active: 'bg-blue-500/20 text-blue-300',
      inactive: 'bg-accented text-muted'
    },
    console: {
      active: 'bg-amber-500/20 text-amber-300',
      inactive: 'bg-accented text-muted'
    },
    a11y: {
      active: 'bg-purple-500/20 text-purple-300',
      inactive: 'bg-accented text-muted'
    }
  }
  return active ? colorMap[id].active : colorMap[id].inactive
}
</script>
