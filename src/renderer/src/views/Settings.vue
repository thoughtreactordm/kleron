<template>
  <div class="flex h-full min-h-0">
    <!-- Sidebar nav -->
    <div class="w-48 border-r border-default shrink-0 p-3">
      <p class="text-xs font-medium uppercase tracking-widest text-muted mb-3">Settings</p>
      <nav class="flex flex-col gap-0.5">
        <button
          v-for="section in sections"
          :key="section.id"
          class="flex items-center gap-2 px-2 py-1.5 rounded text-sm w-full text-left"
          :class="
            activeSection === section.id
              ? 'bg-elevated font-medium'
              : 'text-muted hover:bg-elevated'
          "
          @click="activeSection = section.id"
        >
          <UIcon :name="section.icon" class="size-4" />
          {{ section.label }}
        </button>
      </nav>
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
</script>
