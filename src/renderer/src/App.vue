<template>
  <UApp>
    <TopMenu />

    <UDashboardGroup
      :ui="{ base: 'h-[calc(100vh-var(--ui-header-height))]' }"
      unit="px"
    >
      <!-- Left: File Explorer sidebar -->
      <UDashboardPanel
        v-if="store.isFileExplorerOpen"
        id="file-explorer"
        :default-size="260"
        :min-size="180"
        :max-size="480"
        resizable
      >
        <FileExplorer />
      </UDashboardPanel>

      <!-- Center+Bottom: main content column -->
      <UDashboardPanel id="main-content" class="flex flex-col overflow-hidden">
        <!-- Main view -->
        <div class="flex-1 overflow-auto">
          <RouterView />
        </div>

        <!-- Bottom: Terminal panel -->
        <div
          v-if="store.isTerminalPanelOpen"
          class="border-t border-default flex-shrink-0"
          style="height: 280px"
        >
          <TerminalPanel />
        </div>
      </UDashboardPanel>
    </UDashboardGroup>
  </UApp>
</template>

<script setup lang="ts">
import { useAppStore } from '@renderer/stores/app'
import TopMenu from './components/TopMenu.vue'
import FileExplorer from './components/FileExplorer.vue'
import TerminalPanel from './components/TerminalPanel.vue'

const store = useAppStore()
</script>
