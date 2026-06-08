<template>
  <DockviewProviders>
    <div class="flex h-full min-h-0 flex-col">
      <!-- Header -->
      <PanelHeader title="Settings">
        <template #actions>
          <UTooltip text="Edit as JSON">
            <UButton
              icon="i-lucide-file-json"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="openSettingsJson()"
            />
          </UTooltip>
          <UTooltip text="Close">
            <UButton
              icon="i-lucide-x"
              size="xs"
              variant="ghost"
              color="neutral"
              @click="layoutStore.togglePanel('settings')"
            />
          </UTooltip>
        </template>
      </PanelHeader>

      <!-- Search -->
      <div class="border-b border-default px-4 py-2 shrink-0">
        <UInput
          ref="searchInputRef"
          v-model="searchQuery"
          icon="i-lucide-search"
          placeholder="Search settings..."
          size="sm"
          :ui="{ root: 'w-full', trailing: 'pointer-events-auto' }"
          @keydown.escape="clearSearch"
        >
          <template
            v-if="searchQuery"
            #trailing
          >
            <UButton
              icon="i-lucide-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              @click="clearSearch"
            />
          </template>
        </UInput>
        <p
          v-if="hasQuery"
          class="text-xs text-muted mt-1"
        >
          {{ matchCount }} {{ matchCount === 1 ? 'setting' : 'settings' }} found
        </p>
      </div>

      <!-- Sidebar + content (normal mode) -->
      <div
        v-if="!hasQuery"
        class="flex flex-1 min-h-0"
      >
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
          <SettingsGit v-else-if="activeSection === 'git'" />
          <SettingsPreview v-else-if="activeSection === 'preview'" />
          <SettingsContextCards v-else-if="activeSection === 'contextCards'" />
          <SettingsChat v-else-if="activeSection === 'chat'" />
          <SettingsInsights v-else-if="activeSection === 'insights'" />
          <SettingsAI
            v-else-if="activeSection === 'ai'"
            ref="aiSectionRef"
          />
          <SettingsPiAgent v-else-if="activeSection === 'pi'" />
          <SettingsMcpMarketplace v-else-if="activeSection === 'mcpMarketplace'" />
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
            {{ currentSection?.label }}
            settings coming in a future update.
          </div>
        </div>
      </div>

      <!-- Search results (search mode) -->
      <div
        v-else
        class="flex flex-col flex-1 overflow-auto"
      >
        <PanelEmpty
          v-if="matchCount === 0"
          icon="i-lucide-search-x"
          :title="noResultsTitle"
          description="Try a different search term"
        />
        <div
          v-else
          class="p-8 space-y-10"
        >
          <SettingsStartup
            v-if="matchedSections?.has('startup')"
            :filter="matchedEntries"
          />
          <SettingsGeneral
            v-if="matchedSections?.has('general')"
            :filter="matchedEntries"
          />
          <SettingsEditor
            v-if="matchedSections?.has('editor')"
            :filter="matchedEntries"
          />
          <SettingsTerminal
            v-if="matchedSections?.has('terminal')"
            :filter="matchedEntries"
          />
          <SettingsAppearance
            v-if="matchedSections?.has('appearance')"
            :filter="matchedEntries"
          />
          <SettingsShortcuts v-if="matchedSections?.has('shortcuts')" />
          <SettingsLayout
            v-if="matchedSections?.has('layout')"
            :filter="matchedEntries"
          />
          <SettingsGit
            v-if="matchedSections?.has('git')"
            :filter="matchedEntries"
          />
          <SettingsPreview
            v-if="matchedSections?.has('preview')"
            :filter="matchedEntries"
          />
          <SettingsContextCards
            v-if="matchedSections?.has('contextCards')"
            :filter="matchedEntries"
          />
          <SettingsChat
            v-if="matchedSections?.has('chat')"
            :filter="matchedEntries"
          />
          <SettingsInsights
            v-if="matchedSections?.has('insights')"
            :filter="matchedEntries"
          />
          <SettingsAI
            v-if="matchedSections?.has('ai')"
            ref="aiSectionRef"
            :filter="matchedEntries"
          />
          <SettingsPiAgent v-if="matchedSections?.has('pi')" />
          <SettingsMcpMarketplace v-if="matchedSections?.has('mcpMarketplace')" />
          <SettingsWellbeing
            v-if="matchedSections?.has('wellbeing')"
            :filter="matchedEntries"
          />
          <SettingsWidgets v-if="matchedSections?.has('widgets')" />
        </div>
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import { useLayoutStore } from '@renderer/stores/layout'
import { setSettingsFilePath } from '@renderer/stores/settings'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useSettingsSearch } from '@renderer/composables/useSettingsSearch'
import DockviewProviders from './DockviewProviders.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import SettingsStartup from '../settings/SettingsStartup.vue'
import SettingsGeneral from '../settings/SettingsGeneral.vue'
import SettingsEditor from '../settings/SettingsEditor.vue'
import SettingsTerminal from '../settings/SettingsTerminal.vue'
import SettingsAppearance from '../settings/SettingsAppearance.vue'
import SettingsShortcuts from '../settings/SettingsShortcuts.vue'
import SettingsLayout from '../settings/SettingsLayout.vue'
import SettingsGit from '../settings/SettingsGit.vue'
import SettingsPreview from '../settings/SettingsPreview.vue'
import SettingsContextCards from '../settings/SettingsContextCards.vue'
import SettingsChat from '../settings/SettingsChat.vue'
import SettingsAI from '../settings/SettingsAI.vue'
import SettingsPiAgent from '../settings/SettingsPiAgent.vue'
import SettingsMcpMarketplace from '../settings/SettingsMcpMarketplace.vue'
import SettingsInsights from '../settings/SettingsInsights.vue'
import SettingsWellbeing from '../settings/SettingsWellbeing.vue'
import SettingsWidgets from '../settings/SettingsWidgets.vue'

const layoutStore = useLayoutStore()
const settingsNavigation = useSettingsNavigationStore()
const editorPanel = useEditorPanel()

let unsubOpenFile: (() => void) | null = null

onMounted(() => {
  unsubOpenFile = window.api.onSettingsOpenFile((filePath: string, content: string) => {
    setSettingsFilePath(filePath)
    editorPanel.openFile(filePath, { pin: true, content })
  })
  // Re-probe dependencies so a CLI installed since launch is reflected here.
  useCapabilitiesStore().refresh()
})

onUnmounted(() => {
  unsubOpenFile?.()
})

const sections = [
  { id: 'startup', label: 'Startup', icon: 'i-lucide-rocket' },
  { id: 'general', label: 'General', icon: 'i-lucide-sliders-horizontal' },
  { id: 'editor', label: 'Editor', icon: 'i-lucide-code-2' },
  { id: 'terminal', label: 'Terminal', icon: 'i-lucide-terminal' },
  { id: 'appearance', label: 'Appearance', icon: 'i-lucide-palette' },
  { id: 'layout', label: 'Layout', icon: 'i-lucide-layout-dashboard' },
  { id: 'git', label: 'Git', icon: 'i-lucide-git-branch' },
  { id: 'preview', label: 'Preview', icon: 'i-lucide-play' },
  { id: 'contextCards', label: 'Context Cards', icon: 'i-lucide-layers' },
  { id: 'chat', label: 'Chat', icon: 'i-lucide-message-square' },
  { id: 'insights', label: 'Insights', icon: 'i-lucide-zap' },
  { id: 'ai', label: 'AI / Local Models', icon: 'simple-icons:ollama' },
  { id: 'pi', label: 'Pi Agent', icon: 'i-lucide-pi' },
  { id: 'mcpMarketplace', label: 'MCP Marketplace', icon: 'i-lucide-store' },
  { id: 'wellbeing', label: 'Wellbeing', icon: 'i-lucide-heart-pulse' },
  { id: 'widgets', label: 'Widgets', icon: 'i-lucide-blocks' },
  { id: 'shortcuts', label: 'Keyboard Shortcuts', icon: 'i-lucide-keyboard' }
]

const activeSection = ref('startup')
const currentSection = computed(() => sections.find((s) => s.id === activeSection.value))

const searchQuery = ref('')
const searchInputRef = ref<{ inputRef: HTMLInputElement } | null>(null)
const { hasQuery, matchedEntries, matchedSections, matchCount } = useSettingsSearch(searchQuery)

const noResultsTitle = computed(() => `No settings found for "${searchQuery.value}"`)

function clearSearch(): void {
  searchQuery.value = ''
  searchInputRef.value?.inputRef?.blur()
}

watch(
  () => settingsNavigation.requestedSection,
  () => {
    const section = settingsNavigation.consumeSection()
    if (!section) return
    searchQuery.value = ''
    activeSection.value = section
  },
  { immediate: true }
)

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
