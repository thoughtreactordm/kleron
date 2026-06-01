<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden">
      <!-- Empty state: no active session -->
      <div
        v-if="!activeSessionId"
        class="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6"
      >
        <UIcon
          name="i-lucide-activity"
          class="size-10 text-neutral-600"
        />
        <div>
          <p class="text-sm font-medium text-neutral-400">No active preview session</p>
          <p class="text-xs text-neutral-600 mt-1">Start a preview session to see insights</p>
        </div>
      </div>

      <!-- Active session layout -->
      <template v-else>
        <!-- Toolbar -->
        <div class="shrink-0 border-b border-neutral-800 px-3 py-2">
          <div class="flex items-center gap-2">
            <!-- Severity floor -->
            <USelect
              v-model="severityModel"
              :items="severityItems"
              size="xs"
              color="neutral"
              variant="subtle"
              class="w-24 shrink-0"
            />

            <!-- Search -->
            <UInput
              v-model="searchModel"
              placeholder="Search…"
              size="xs"
              color="neutral"
              variant="subtle"
              leading-icon="i-lucide-search"
              class="flex-1 min-w-0"
            />

            <!-- Clear all -->
            <UButton
              icon="i-lucide-trash-2"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="feedStore.events.length === 0"
              @click="feedStore.clearAll()"
            />
          </div>
        </div>

        <!-- Tab bar -->
        <div class="shrink-0 flex items-center gap-0.5 px-2 pt-1 pb-0 border-b border-neutral-800">
          <button
            v-for="tab in TABS"
            :key="tab.id"
            class="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors rounded-t-md -mb-px"
            :class="tabClass(tab.id)"
            @click="feedStore.setActiveTab(tab.id)"
          >
            <UIcon
              :name="tab.icon"
              class="size-3.5"
            />
            {{ tab.label }}
            <span
              v-if="tab.count > 0"
              class="ml-0.5 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[10px] font-semibold"
              :class="
                feedStore.activeTab === tab.id
                  ? 'bg-primary-500/20 text-primary-300'
                  : 'bg-neutral-700 text-neutral-400'
              "
            >
              {{ tab.count }}
            </span>
          </button>
        </div>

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
import DockviewProviders from './DockviewProviders.vue'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useInsightsFeedStore } from '@renderer/stores/insightsFeed'
import { useSettingsStore } from '@renderer/stores/settings'
import { useInsightsFeed } from '@renderer/composables/useInsightsFeed'
import type { InsightSeverity } from '@shared/builder/insights'
import type { InsightsTab } from '@renderer/stores/insightsFeed'
import ConsoleTab from './insights/ConsoleTab.vue'
import NetworkTab from './insights/NetworkTab.vue'
import StorageTab from './insights/StorageTab.vue'

const appStore = useAppStore()
const previewSessionsStore = usePreviewSessionsStore()
const feedStore = useInsightsFeedStore()
const settingsStore = useSettingsStore()

const projectRoot = computed(() => appStore.currentProject?.path ?? null)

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

// Tab definitions
interface TabDef {
  id: InsightsTab
  label: string
  icon: string
  count: number
}

const TABS = computed<TabDef[]>(() => [
  {
    id: 'console',
    label: 'Console',
    icon: 'i-lucide-terminal',
    count: feedStore.consoleEventCount
  },
  {
    id: 'network',
    label: 'Network',
    icon: 'i-lucide-globe',
    count: feedStore.networkEventCount
  },
  {
    id: 'storage',
    label: 'Storage',
    icon: 'i-lucide-database',
    count: 0
  }
])

function tabClass(tabId: InsightsTab): string {
  if (feedStore.activeTab === tabId) {
    return 'text-neutral-200 border-b-2 border-b-primary-500 bg-neutral-800/40'
  }
  return 'text-neutral-500 hover:text-neutral-300 border-b-2 border-b-transparent hover:bg-neutral-800/30'
}

// Severity filter model
const severityItems: Array<{ label: string; value: InsightSeverity }> = [
  { label: 'All', value: 'info' },
  { label: 'Warn+', value: 'warn' },
  { label: 'Error', value: 'error' }
]

const severityModel = computed<InsightSeverity>({
  get: () => feedStore.severityFloor,
  set: (v) => feedStore.setSeverityFloor(v)
})

// Search model
const searchModel = computed<string>({
  get: () => feedStore.searchQuery,
  set: (v) => feedStore.setSearchQuery(v)
})
</script>
