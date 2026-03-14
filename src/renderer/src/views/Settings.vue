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

      <!-- Startup section -->
      <div v-if="activeSection === 'startup'" class="space-y-6">
        <UFormField label="Reopen last project on startup" :description="reopenDescription">
          <USwitch :model-value="reopenLastProject" @update:model-value="setReopenLastProject" />
        </UFormField>
      </div>

      <!-- General section -->
      <div v-else-if="activeSection === 'general'" class="space-y-6">
        <UFormField
          label="Skip delete confirmation"
          description="When enabled, files are deleted immediately without a confirmation dialog."
        >
          <USwitch :model-value="skipDeleteConfirm" @update:model-value="setSkipDeleteConfirm" />
        </UFormField>
      </div>

      <!-- Editor section -->
      <div v-else-if="activeSection === 'editor'" class="space-y-6">
        <UFormField label="Font Family" description="Font stack used in the code editor.">
          <UInput v-model="fontFamily" class="w-full font-mono" />
        </UFormField>

        <UFormField label="Font Size" description="Editor font size in pixels (8–32).">
          <UInput
            v-model.number="fontSize"
            type="number"
            :min="8"
            :max="32"
            :step="1"
            class="w-24"
          />
        </UFormField>

        <UFormField label="Color Theme" description="Monaco editor color theme.">
          <USelect v-model="theme" :items="themeOptions" value-key="value" class="w-48" />
        </UFormField>
      </div>

      <!-- Placeholder for other sections -->
      <div v-else class="rounded-lg border border-default p-6 text-sm text-muted text-center">
        <UIcon name="i-lucide-construction" class="size-6 mx-auto mb-2" />
        {{ currentSection?.label }} settings coming in a future update.
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import { useSettings } from '@renderer/composables/useSettings'
import { useEditorSettings } from '@renderer/composables/useEditorSettings'

const { reopenLastProject, skipDeleteConfirm, load, setReopenLastProject, setSkipDeleteConfirm } =
  useSettings()

const { fontFamily, fontSize, theme, load: loadEditorSettings } = useEditorSettings()

const themeOptions = [
  { label: 'Dark', value: 'vs-dark' },
  { label: 'Light', value: 'vs' },
  { label: 'High Contrast', value: 'hc-black' }
]

const reopenDescription =
  'When enabled, the last opened project reopens automatically on app launch.'

onMounted(() => {
  load()
  loadEditorSettings()
})

const sections = [
  {
    id: 'startup',
    label: 'Startup',
    icon: 'i-lucide-rocket',
    description: 'App launch behavior and welcome screen.'
  },
  {
    id: 'general',
    label: 'General',
    icon: 'i-lucide-sliders-horizontal',
    description: 'App-wide preferences and defaults.'
  },
  {
    id: 'editor',
    label: 'Editor',
    icon: 'i-lucide-code-2',
    description: 'Monaco editor font, size, and color theme.'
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

const activeSection = ref('startup')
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
