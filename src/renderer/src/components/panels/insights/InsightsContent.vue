<template>
  <div class="h-full flex flex-col overflow-hidden">
    <!-- Top strip: tablist when a session is active, compact label row when empty.
         Host controls sit beside UTabs (never inside its tablist) so they stay
         reachable even before a Browser session starts. -->
    <div
      class="shrink-0 flex items-stretch justify-between gap-2 border-b border-default bg-elevated dark:bg-neutral-950/40 pr-2"
    >
      <UTabs
        v-if="activeSessionId"
        :items="tabItems"
        :model-value="feedStore.activeTab"
        :content="false"
        activation-mode="manual"
        color="neutral"
        variant="link"
        size="xs"
        class="flex-1 min-w-0"
        :ui="PANEL_TABS_UI_IN_STRIP"
        @update:model-value="(v: string | number) => feedStore.setActiveTab(v as InsightsTab)"
      />
      <div
        v-else
        class="flex flex-1 items-center gap-1.5 px-3 py-1.5 min-w-0"
      >
        <UIcon
          name="i-tabler-bolt"
          class="size-3.5 shrink-0 text-muted"
        />
        <span class="text-xs font-medium text-muted truncate">Insights</span>
      </div>

      <div
        v-if="!hideHostControls"
        class="flex items-center gap-0.5 shrink-0 py-0.5"
      >
        <template v-if="mode === 'docked'">
          <IconButton
            :label="dockEdge === 'bottom' ? 'Dock Insights to right' : 'Dock Insights to bottom'"
            :icon="
              dockEdge === 'bottom' ? 'i-tabler-layout-sidebar-right' : 'i-tabler-layout-bottombar'
            "
            size="xs"
            variant="ghost"
            color="neutral"
            data-testid="insights-toggle-dock-edge"
            @click="emit('toggleDockEdge')"
          />
          <IconButton
            label="Undock to Panel"
            icon="i-tabler-external-link"
            size="xs"
            variant="ghost"
            color="neutral"
            data-testid="insights-undock-btn"
            @click="emit('undock')"
          />
          <IconButton
            label="Close Insights"
            icon="i-tabler-x"
            size="xs"
            variant="ghost"
            color="neutral"
            data-testid="insights-close-btn"
            @click="emit('close')"
          />
        </template>
        <UButton
          v-else
          label="Dock in Browser"
          icon="i-tabler-layout-bottombar-collapse"
          size="xs"
          variant="ghost"
          color="neutral"
          data-testid="insights-dock-btn"
          @click="emit('dock')"
        />
      </div>
    </div>

    <!-- Empty state: no active session -->
    <PanelEmpty
      v-if="!activeSessionId"
      icon="i-tabler-activity"
      title="No active Browser session"
      description="Start a Browser session to see insights"
    />

    <!-- Active tab content -->
    <div
      v-else
      class="flex-1 min-h-0 overflow-hidden"
    >
      <ConsoleTab
        v-if="feedStore.activeTab === 'console'"
        :active-session-id="activeSessionId"
      />
      <NetworkTab v-else-if="feedStore.activeTab === 'network'" />
      <StorageTab
        v-else-if="feedStore.activeTab === 'storage'"
        :active-session-id="activeSessionId"
        :active-tab-id="activeTabId"
      />
      <AccessibilityTab
        v-else-if="feedStore.activeTab === 'a11y'"
        :active-session-id="activeSessionId"
        :active-tab-id="activeTabId"
        :page-url="activeTabUrl"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import IconButton from '@renderer/components/shared/IconButton.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { PANEL_TABS_UI_IN_STRIP } from '../_shared/panelTabs'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useInsightsFeedStore, type InsightsTab } from '@renderer/stores/insightsFeed'
import { useSettingsStore } from '@renderer/stores/settings'
import { useInsightsFeed } from '@renderer/composables/useInsightsFeed'
import { usePreviewRoot } from '@renderer/composables/usePreviewRoot'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import type { InsightsDockEdge } from '@shared/preview/insights'
import ConsoleTab from './ConsoleTab.vue'
import NetworkTab from './NetworkTab.vue'
import StorageTab from './StorageTab.vue'
import AccessibilityTab from './AccessibilityTab.vue'

const props = withDefaults(
  defineProps<{
    mode: 'docked' | 'panel'
    dockEdge?: InsightsDockEdge
    hideHostControls?: boolean
    spaceId?: string | null
  }>(),
  {
    dockEdge: 'bottom',
    hideHostControls: false,
    spaceId: null
  }
)

const emit = defineEmits<{
  undock: []
  dock: []
  close: []
  toggleDockEdge: []
}>()

const previewSessionsStore = usePreviewSessionsStore()
const feedStore = useInsightsFeedStore()
const settingsStore = useSettingsStore()
const spaceGrid = useSpaceGrid()

// Bind to the same session the Browser panel runs — the active repo (Picker).
const { previewRoot: projectRoot } = usePreviewRoot()

const activeSession = computed(() => {
  if (!projectRoot.value) return null
  return previewSessionsStore.sessionForProject(projectRoot.value)
})

const activeSessionId = computed(() => activeSession.value?.id ?? null)
const activeTabId = computed(() => activeSession.value?.activeTabId ?? null)
const activeTabUrl = computed(() => {
  const session = activeSession.value
  if (!session) return null
  const tab = session.activeTabId ? session.tabs.find((t) => t.id === session.activeTabId) : null
  return tab?.url ?? session.url ?? null
})

const readySessionId = computed(() => {
  const session = activeSession.value
  if (!session || !session.debuggerAttached) return null
  return session.id
})

// Wire ref-counted IPC subscriptions + CDP domain lifecycle
useInsightsFeed(readySessionId, props.spaceId ?? spaceGrid?.spaceId ?? null, activeTabId)

// Apply default tab from settings once per app session so dock <-> undock
// never resets the tab the user switched to.
const defaultTab = settingsStore.get('insights.defaultTab') as InsightsTab
if (defaultTab) {
  feedStore.applyDefaultTabOnce(defaultTab)
}

// Counts are quiet subtle badges, as on the Agents table's filter tabs.
const tabItems = computed<TabsItem[]>(() =>
  (
    [
      {
        value: 'console',
        label: 'Console',
        icon: 'i-tabler-terminal-2',
        count: feedStore.consoleEventCount
      },
      {
        value: 'network',
        label: 'Network',
        icon: 'i-tabler-world',
        count: feedStore.networkEventCount
      },
      { value: 'storage', label: 'Storage', icon: 'i-tabler-database', count: 0 },
      {
        value: 'a11y',
        label: 'Accessibility',
        icon: 'i-tabler-accessible',
        count: feedStore.a11yFindingCount
      }
    ] as const
  ).map(({ count, ...tab }) => ({
    ...tab,
    badge: count > 0 ? { label: String(count), color: 'neutral', variant: 'subtle' } : undefined
  }))
)
</script>
