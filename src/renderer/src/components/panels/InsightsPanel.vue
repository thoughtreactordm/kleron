<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden">
      <!-- Empty state: no active session -->
      <PanelEmpty
        v-if="!activeSessionId"
        icon="i-lucide-activity"
        title="No active preview session"
        description="Start a preview session to see insights"
      />

      <!-- Active session layout: the in-panel tab strip, then the tab, which
           owns its header (filters, search, actions) like Prose and Wiki. -->
      <template v-else>
        <UTabs
          :items="tabItems"
          :model-value="feedStore.activeTab"
          :content="false"
          activation-mode="manual"
          color="neutral"
          variant="link"
          size="xs"
          class="shrink-0"
          :ui="PANEL_TABS_UI"
          @update:model-value="(v: string | number) => feedStore.setActiveTab(v as InsightsTab)"
        />

        <!-- Tab content -->
        <div class="flex-1 min-h-0 overflow-hidden">
          <ConsoleTab
            v-if="feedStore.activeTab === 'console'"
            :active-session-id="activeSessionId"
          />
          <NetworkTab v-else-if="feedStore.activeTab === 'network'" />
          <StorageTab
            v-else-if="feedStore.activeTab === 'storage'"
            :active-session-id="activeSessionId"
          />
        </div>
      </template>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import { PANEL_TABS_UI } from './_shared/panelTabs'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useSettingsStore } from '@renderer/stores/settings'
import { useInsightsFeed } from '@renderer/composables/useInsightsFeed'
import { usePreviewRoot } from '@renderer/composables/usePreviewRoot'
import type { InsightsTab } from '@renderer/stores/insightsFeed'
import ConsoleTab from './insights/ConsoleTab.vue'
import NetworkTab from './insights/NetworkTab.vue'
import StorageTab from './insights/StorageTab.vue'

const previewSessionsStore = usePreviewSessionsStore()
const feedStore = useInsightsFeedStore()
const settingsStore = useSettingsStore()

// Bind to the same session the Preview panel runs — the active repo (Picker).
const { previewRoot: projectRoot } = usePreviewRoot()

const activeSession = computed(() => {
  if (!projectRoot.value) return null
  return previewSessionsStore.sessionForProject(projectRoot.value)
})

const activeSessionId = computed(() => activeSession.value?.id ?? null)

const readySessionId = computed(() => {
  const session = activeSession.value
  if (!session || !session.debuggerAttached) return null
  return session.id
})

// Wire IPC subscriptions + CDP domain lifecycle
useInsightsFeed(readySessionId)

// Set default tab from settings on first load
const defaultTab = settingsStore.get('insights.defaultTab') as InsightsTab
if (defaultTab && defaultTab !== feedStore.activeTab) {
  feedStore.setActiveTab(defaultTab)
}

// Counts are quiet subtle badges, as on the Agents table's filter tabs.
const tabItems = computed<TabsItem[]>(() =>
  (
    [
      {
        value: 'console',
        label: 'Console',
        icon: 'i-lucide-terminal',
        count: feedStore.consoleEventCount
      },
      {
        value: 'network',
        label: 'Network',
        icon: 'i-lucide-globe',
        count: feedStore.networkEventCount
      },
      { value: 'storage', label: 'Storage', icon: 'i-lucide-database', count: 0 }
    ] as const
  ).map(({ count, ...tab }) => ({
    ...tab,
    badge: count > 0 ? { label: String(count), color: 'neutral', variant: 'subtle' } : undefined
  }))
)
</script>
