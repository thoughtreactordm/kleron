<template>
  <div class="flex h-full min-h-0">
    <!-- Sidebar nav -->
    <div class="w-56 border-r border-default shrink-0 p-3">
      <p class="text-xs font-medium uppercase tracking-widest text-muted mb-3">Settings</p>
      <UNavigationMenu
        :items="navItems"
        orientation="vertical"
        color="neutral"
        variant="pill"
        class="w-full"
      />
    </div>

    <!-- Content area -->
    <div class="flex-1 p-8 overflow-auto">
      <h2 class="text-lg font-semibold mb-1">{{ currentSection?.label }}</h2>
      <p class="text-sm text-muted mb-6">{{ currentSection?.description }}</p>
      <div class="rounded-lg border border-default p-6 text-sm text-muted text-center">
        <UIcon name="i-lucide-construction" class="size-6 mx-auto mb-2" />
        {{ currentSection?.label }} settings coming in a future update.
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'

const sections = [
  {
    id: 'general',
    label: 'General',
    icon: 'i-lucide-sliders-horizontal',
    description: 'App-wide preferences and defaults.'
  },
  {
    id: 'appearance',
    label: 'Appearance',
    icon: 'i-lucide-palette',
    description: 'Theme colors, font size, and UI density.'
  },
  {
    id: 'agents',
    label: 'Agents',
    icon: 'i-lucide-bot',
    description: 'Configure Claude, Cursor Composer, and other agents.'
  },
  {
    id: 'mcp',
    label: 'MCP',
    icon: 'i-lucide-plug',
    description: 'Manage MCP servers and tool access.'
  },
  {
    id: 'shortcuts',
    label: 'Keyboard Shortcuts',
    icon: 'i-lucide-keyboard',
    description: 'View and customize keyboard bindings.'
  }
]

const activeSection = ref('general')
const currentSection = computed(() => sections.find((s) => s.id === activeSection.value))

const navItems = computed<NavigationMenuItem[]>(() =>
  sections.map((s) => ({
    label: s.label,
    icon: s.icon,
    value: s.id,
    active: activeSection.value === s.id,
    onSelect: () => {
      activeSection.value = s.id
    }
  }))
)
</script>
