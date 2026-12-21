<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- Search is the header: the host's actions (Settings panel: Edit as
         JSON, Close) sit beside it instead of under a redundant title. -->
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <UInput
          ref="searchInputRef"
          v-model="searchQuery"
          aria-label="Search settings"
          icon="i-tabler-search"
          placeholder="Search settings..."
          size="sm"
          class="min-w-0 flex-1"
          :ui="{ trailing: 'pointer-events-auto' }"
          @keydown.escape="clearSearch"
        >
          <template
            v-if="searchQuery"
            #trailing
          >
            <UButton
              icon="i-tabler-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              aria-label="Clear search"
              @click="clearSearch"
            />
          </template>
        </UInput>
        <span
          v-if="hasQuery"
          class="type-supporting text-muted shrink-0 whitespace-nowrap"
        >
          {{ matchCount }} {{ matchCount === 1 ? 'setting' : 'settings' }}
        </span>
      </div>
      <template
        v-if="$slots.actions"
        #actions
      >
        <slot name="actions" />
      </template>
    </PanelHeader>

    <!-- Sidebar + content (normal mode) -->
    <div
      v-if="!hasQuery"
      class="flex flex-1 min-h-0"
    >
      <!-- Sidebar nav -->
      <div class="w-56 border-r border-default shrink-0 p-3 overflow-auto">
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
        <component :is="SECTION_COMPONENTS[activeSection]" />
      </div>
    </div>

    <!-- Search results (search mode) -->
    <div
      v-else
      class="flex flex-col flex-1 overflow-auto"
    >
      <PanelEmpty
        v-if="matchCount === 0"
        icon="i-tabler-search-off"
        :title="noResultsTitle"
        description="Try a different search term"
      />
      <div
        v-else
        class="p-8 space-y-10"
      >
        <template
          v-for="section in SETTINGS_SECTIONS"
          :key="section.id"
        >
          <component
            :is="SECTION_COMPONENTS[section.id]"
            v-if="matchedSections?.has(section.id)"
            :filter="matchedEntries"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, type Component } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { NavigationMenuItem } from '@nuxt/ui'
import {
  SETTINGS_SECTIONS,
  SETTINGS_SECTION_CATEGORIES,
  type SettingsSectionId
} from '@shared/settings'
import { setSettingsFilePath, useSettingsStore } from '@renderer/stores/settings'
import { listRoutingProfiles } from '@shared/delegate/route'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { useSettingsSearch, type SearchableEntry } from '@renderer/composables/useSettingsSearch'
import { itemEntryId } from '@renderer/composables/useSettingsItems'
import { useWidgetStore } from '@renderer/stores/widgets'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { useMcpLibrary } from '@renderer/composables/useMcpLibrary'
import { PROVIDER_BRANDS } from '@renderer/utils/providerBrands'
import PanelEmpty from '../panels/_shared/PanelEmpty.vue'
import PanelHeader from '../panels/_shared/PanelHeader.vue'
import SettingsGeneral from './SettingsGeneral.vue'
import SettingsAppearance from './SettingsAppearance.vue'
import SettingsLayout from './SettingsLayout.vue'
import SettingsShortcuts from './SettingsShortcuts.vue'
import SettingsWellbeing from './SettingsWellbeing.vue'
import SettingsWidgets from './SettingsWidgets.vue'
import SettingsChat from './SettingsChat.vue'
import SettingsVoice from './SettingsVoice.vue'
import SettingsArtifacts from './SettingsArtifacts.vue'
import SettingsAgentBridge from './SettingsAgentBridge.vue'
import SettingsDelegation from './SettingsDelegation.vue'
import SettingsRouting from './SettingsRouting.vue'
import SettingsSquad from './SettingsSquad.vue'
import SettingsOllama from './SettingsOllama.vue'
import SettingsProviders from './SettingsProviders.vue'
import SettingsEditor from './SettingsEditor.vue'
import SettingsLanguageServers from './SettingsLanguageServers.vue'
import SettingsTerminal from './SettingsTerminal.vue'
import SettingsFilesGit from './SettingsFilesGit.vue'
import SettingsPreview from './SettingsPreview.vue'
import SettingsKanban from './SettingsKanban.vue'
import SettingsWiki from './SettingsWiki.vue'
import SettingsProse from './SettingsProse.vue'
import SettingsNotifications from './SettingsNotifications.vue'
import SettingsStorage from './SettingsStorage.vue'
import SettingsRemote from './SettingsRemote.vue'

/** The tab component for each section in SETTINGS_SECTIONS. */
const SECTION_COMPONENTS: Record<SettingsSectionId, Component> = {
  general: SettingsGeneral,
  appearance: SettingsAppearance,
  layout: SettingsLayout,
  shortcuts: SettingsShortcuts,
  notifications: SettingsNotifications,
  storage: SettingsStorage,
  remote: SettingsRemote,
  wellbeing: SettingsWellbeing,
  widgets: SettingsWidgets,
  chat: SettingsChat,
  voice: SettingsVoice,
  artifacts: SettingsArtifacts,
  bridge: SettingsAgentBridge,
  delegation: SettingsDelegation,
  routing: SettingsRouting,
  squad: SettingsSquad,
  ollama: SettingsOllama,
  providers: SettingsProviders,
  editor: SettingsEditor,
  languageServers: SettingsLanguageServers,
  prose: SettingsProse,
  terminal: SettingsTerminal,
  files: SettingsFilesGit,
  preview: SettingsPreview,
  kanban: SettingsKanban,
  wiki: SettingsWiki
}

const settingsNavigation = useSettingsNavigationStore()
const editorPanel = useEditorPanel()

useIpcListener(window.api.onSettingsOpenFile, (filePath: string, content: string) => {
  setSettingsFilePath(filePath)
  editorPanel.openFile(filePath, { pin: true, content })
})

onMounted(() => {
  // Re-probe dependencies so a CLI installed since launch is reflected here.
  useCapabilitiesStore().refresh()
})

const activeSection = ref<SettingsSectionId>('general')

const searchQuery = ref('')
const searchInputRef = ref<{ inputRef: HTMLInputElement } | null>(null)
const widgetStore = useWidgetStore()
// Widgets are discovered at run time, so search learns their names here (WS45-6).
const widgetSearchEntries = (): SearchableEntry[] => [
  ...widgetStore.allWidgets.map((w) => ({
    id: itemEntryId('widgets', w.manifest.id),
    section: 'widgets' as const,
    label: w.manifest.name,
    description: `by ${w.manifest.author}`
  })),
  ...widgetStore.skipped.map((s) => ({
    id: itemEntryId('widgets', `skipped:${s.id}`),
    section: 'widgets' as const,
    label: s.name,
    description: s.id
  }))
]
// So are external MCP servers (WS45-7). Their list loads the first time search is used.
const mcpLibrary = useMcpLibrary()
const mcpSearchEntries = (): SearchableEntry[] =>
  mcpLibrary.entries.value.map((e) => ({
    id: itemEntryId('bridge', e.id),
    section: 'bridge' as const,
    label: e.name,
    description: `MCP server · ${e.client === 'claude' ? 'Claude Code' : 'Codex'} · ${e.source}`
  }))
// And routing profiles, which share one record key (WS45-12).
const settingsStore = useSettingsStore()
const routingProfileSearchEntries = (): SearchableEntry[] =>
  listRoutingProfiles(settingsStore.get('agents.delegator.router.profiles')).map((e) => ({
    id: itemEntryId('routing', e.id),
    section: 'routing' as const,
    label: e.profile.name,
    description: e.profile.description || 'Routing profile'
  }))
// And each provider brand's page by name (spec-settings-providers PR3).
const providerSearchEntries = (): SearchableEntry[] =>
  PROVIDER_BRANDS.filter((b) => !b.linksTo).map((b) => ({
    id: itemEntryId('providers', b.brand),
    section: 'providers' as const,
    label: b.name,
    description: `${b.access}: sign-in status, re-check and its settings`
  }))
// And each Familiar's page by name, broken files by file name (spec-settings-squad SQ9).
const squad = useSquadStatusStore()
const squadSearchEntries = (): SearchableEntry[] => [
  ...(squad.list?.familiars ?? []).map((f) => ({
    id: itemEntryId('squad', f.id),
    section: 'squad' as const,
    label: f.name,
    description: f.outcome
  })),
  ...(squad.list?.broken ?? []).map((b) => ({
    id: itemEntryId('squad', b.id),
    section: 'squad' as const,
    label: `${b.id}.md`,
    description: b.error
  }))
]
const { hasQuery, matchedEntries, matchedSections, matchCount } = useSettingsSearch(
  searchQuery,
  () => [
    ...widgetSearchEntries(),
    ...mcpSearchEntries(),
    ...routingProfileSearchEntries(),
    ...providerSearchEntries(),
    ...squadSearchEntries()
  ]
)
watch(hasQuery, (searching) => {
  if (!searching) return
  void mcpLibrary.ensureLoaded()
  squad.ensureLoaded()
})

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

watch(
  () => settingsNavigation.requestedQuery,
  () => {
    const query = settingsNavigation.consumeQuery()
    if (query !== null) searchQuery.value = query
  },
  { immediate: true }
)

// After the section renders, bring the requested group into view.
watch(
  () => settingsNavigation.requestedAnchor,
  async () => {
    const anchor = settingsNavigation.consumeAnchor()
    if (!anchor) return
    await nextTick()
    document.getElementById(anchor)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  },
  { immediate: true }
)

// One group per category, headed by a label item, in SETTINGS_SECTIONS order.
const navItems = computed<NavigationMenuItem[][]>(() =>
  SETTINGS_SECTION_CATEGORIES.map((category) => [
    { label: category, type: 'label' as const },
    ...SETTINGS_SECTIONS.filter((s) => s.category === category).map((s) => ({
      label: s.label,
      icon: s.icon,
      value: s.id,
      active: activeSection.value === s.id,
      onSelect: () => {
        activeSection.value = s.id
      }
    }))
  ])
)
</script>
