<template>
  <DockviewProviders>
    <div class="panel-body">
      <div class="flex flex-col h-full overflow-hidden">
        <UTabs
          v-if="codeStore.tabs.length > 0"
          :items="tabItems"
          :model-value="codeStore.activeTabId ?? undefined"
          :unmount-on-hide="false"
          color="neutral"
          variant="link"
          size="xs"
          class="h-full min-h-0"
          :ui="{
            root: 'items-stretch',
            list: 'shrink-0 px-2',
            content: 'flex-1 min-h-0 relative'
          }"
          @update:model-value="onTabSelect"
        >
          <template #trailing="{ item }">
            <UButton
              icon="i-lucide-x"
              size="2xs"
              variant="ghost"
              color="neutral"
              @click.stop="onCloseTab(String(item.value))"
            />
          </template>

          <template v-for="tab in codeStore.tabs" #[tab.id] :key="tab.id">
            <div class="absolute inset-0 w-full h-full">
              <CodeTab :tab="tab" />
            </div>
          </template>
        </UTabs>

        <div v-else class="flex flex-1 items-center justify-center">
          <div class="text-center text-muted">
            <UIcon name="i-lucide-code-2" class="mx-auto mb-3 size-10 text-neutral-600" />
            <p class="text-sm">Open a file to start editing</p>
          </div>
        </div>
      </div>

      <UModal v-model:open="closeConfirmOpen" title="Unsaved changes">
        <template #body>
          <p class="text-sm text-muted">This file has unsaved changes. Close anyway?</p>
        </template>
        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton label="Cancel" variant="ghost" color="neutral" @click="cancelClose" />
            <UButton label="Close" variant="soft" color="error" @click="confirmClose" />
          </div>
        </template>
      </UModal>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed, ref } from 'vue'
import { useCodeStore } from '@renderer/stores/code'
import CodeTab from '@renderer/components/code/CodeTab.vue'
import DockviewProviders from './DockviewProviders.vue'

const codeStore = useCodeStore()

const closeConfirmOpen = ref(false)
const tabToClose = ref<string | null>(null)

const tabItems = computed<TabsItem[]>(() =>
  codeStore.tabs.map((tab) => ({
    value: tab.id,
    label: tab.title + (tab.isDirty ? ' ●' : ''),
    slot: tab.id,
    ui: tab.preview ? ({ label: 'italic opacity-60' } as TabsItem['ui']) : undefined
  }))
)

function onTabSelect(value: string | number): void {
  const id = String(value)
  codeStore.setActive(id)
  const tab = codeStore.getTab(id)
  if (tab?.preview) {
    codeStore.pinTab(id)
  }
}

function onCloseTab(id: string): void {
  const tab = codeStore.getTab(id)
  if (!tab) return
  if (tab.isDirty) {
    tabToClose.value = id
    closeConfirmOpen.value = true
    return
  }
  codeStore.closeTab(id)
}

function cancelClose(): void {
  closeConfirmOpen.value = false
  tabToClose.value = null
}

function confirmClose(): void {
  if (tabToClose.value) {
    codeStore.closeTab(tabToClose.value)
    tabToClose.value = null
  }
  closeConfirmOpen.value = false
}
</script>

<style scoped>
.panel-body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
