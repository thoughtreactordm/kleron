<template>
  <DockviewProviders>
    <div class="flex h-full min-h-0 flex-col">
      <!-- Header -->
      <div class="flex items-center justify-between border-b border-default px-4 py-2 shrink-0">
        <p class="text-sm font-medium">Settings</p>
        <div class="flex items-center gap-1">
          <UButton
            icon="i-lucide-file-json"
            size="xs"
            variant="ghost"
            color="neutral"
            title="Edit as JSON"
            @click="openSettingsJson()"
          />
          <UButton
            icon="i-lucide-x"
            size="xs"
            variant="ghost"
            color="neutral"
            title="Close"
            @click="layoutStore.togglePanel('settings')"
          />
        </div>
      </div>

      <!-- Sidebar + content -->
      <div class="flex flex-1 min-h-0">
        <!-- Sidebar nav -->
        <div class="w-56 border-r border-default shrink-0 p-3">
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
          <SettingsStartup v-if="activeSection === 'startup'" />
          <SettingsGeneral v-else-if="activeSection === 'general'" />
          <SettingsEditor v-else-if="activeSection === 'editor'" />
          <SettingsTerminal v-else-if="activeSection === 'terminal'" />
          <SettingsAppearance v-else-if="activeSection === 'appearance'" />
          <SettingsShortcuts v-else-if="activeSection === 'shortcuts'" />
          <SettingsLayout v-else-if="activeSection === 'layout'" />
          <SettingsBuilder v-else-if="activeSection === 'builder'" />
          <SettingsPreview v-else-if="activeSection === 'preview'" />
          <SettingsChat v-else-if="activeSection === 'chat'" />
          <SettingsAI
            v-else-if="activeSection === 'ai'"
            ref="aiSectionRef"
          />
          <SettingsPiAgent v-else-if="activeSection === 'pi'" />
          <SettingsWellbeing v-else-if="activeSection === 'wellbeing'" />
          <SettingsWidgets v-else-if="activeSection === 'widgets'" />
          <div
            v-else
            class="rounded-lg border border-default p-6 text-sm text-muted text-center"
          >
            <UIcon
              name="i-lucide-construction"
              class="size-6 mx-auto mb-2"
            />
            {{ currentSection?.label }} settings coming in a future update.
          </div>
        </div>
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import { useLayoutStore } from '@renderer/stores/layout'
import DockviewProviders from './DockviewProviders.vue'
import SettingsStartup from '../settings/SettingsStartup.vue'
import SettingsGeneral from '../settings/SettingsGeneral.vue'
import SettingsEditor from '../settings/SettingsEditor.vue'
import SettingsTerminal from '../settings/SettingsTerminal.vue'
import SettingsAppearance from '../settings/SettingsAppearance.vue'
import SettingsShortcuts from '../settings/SettingsShortcuts.vue'
import SettingsLayout from '../settings/SettingsLayout.vue'
import SettingsBuilder from '../settings/SettingsBuilder.vue'
import SettingsPreview from '../settings/SettingsPreview.vue'
import SettingsChat from '../settings/SettingsChat.vue'
import SettingsAI from '../settings/SettingsAI.vue'
import SettingsPiAgent from '../settings/SettingsPiAgent.vue'
import SettingsWellbeing from '../settings/SettingsWellbeing.vue'
import SettingsWidgets from '../settings/SettingsWidgets.vue'

const layoutStore = useLayoutStore()

const sections = [
  { id: 'startup', label: 'Startup', icon: 'i-lucide-rocket' },
  { id: 'general', label: 'General', icon: 'i-lucide-sliders-horizontal' },
  { id: 'editor', label: 'Editor', icon: 'i-lucide-code-2' },
  { id: 'terminal', label: 'Terminal', icon: 'i-lucide-terminal' },
  { id: 'appearance', label: 'Appearance', icon: 'i-lucide-palette' },
  { id: 'layout', label: 'Layout', icon: 'i-lucide-layout-dashboard' },
  { id: 'builder', label: 'Builder', icon: 'i-lucide-construction' },
  { id: 'preview', label: 'Preview', icon: 'i-lucide-play' },
  { id: 'chat', label: 'Chat', icon: 'i-lucide-message-square' },
  { id: 'ai', label: 'AI / Local Models', icon: 'simple-icons:ollama' },
  { id: 'pi', label: 'Pi Agent', icon: 'i-lucide-pi' },
  { id: 'wellbeing', label: 'Wellbeing', icon: 'i-lucide-heart-pulse' },
  { id: 'widgets', label: 'Widgets', icon: 'i-lucide-blocks' },
  { id: 'mcp', label: 'MCP', icon: 'i-lucide-plug' },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: 'i-lucide-keyboard' }
]

const activeSection = ref('startup')
const currentSection = computed(() => sections.find((s) => s.id === activeSection.value))

const aiSectionRef = ref<InstanceType<typeof SettingsAI> | null>(null)

watch(activeSection, (section) => {
  if (section === 'ai') {
    const ai = aiSectionRef.value
    if (ai && ai.ollamaModels.length === 0 && !ai.ollamaModelsLoading) {
      ai.fetchOllamaModels()
    }
  }
})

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

function openSettingsJson(): void {
  window.api.settingsOpenFile()
}
</script>
