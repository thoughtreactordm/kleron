<template>
  <section
    id="terminal-panel"
    class="flex flex-col h-full overflow-hidden bg-elevated font-mono text-sm"
  >
    <UTabs
      v-if="pane && pane.tabs.length > 0"
      :items="tabItems"
      :model-value="pane.activeTabId ?? undefined"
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
      <template #leading="{ item }">
        <template v-if="item.value !== 'add_tab'">
          <input
            v-if="renamingTabId === item.value"
            ref="renameInputRef"
            v-model="renameValue"
            class="bg-transparent outline-none border-b border-primary/50 text-sm font-mono w-20"
            @keydown.enter.stop="commitRename"
            @keydown.escape.stop="renamingTabId = null"
            @blur="commitRename"
            @click.stop
            @dblclick.stop
          />
          <span
            v-else
            class="cursor-text select-none"
            @dblclick.stop="startRename(String(item.value))"
            >{{ getTab(item.value)?.title ?? item.label }}</span
          >
        </template>
      </template>

      <template #trailing="{ item }">
        <UButton
          v-if="item.value !== 'add_tab' && getTab(item.value)?.remoteControlUrl"
          icon="i-lucide-globe"
          size="2xs"
          variant="ghost"
          color="primary"
          title="Show remote control QR code"
          @click.stop="showRemoteControl(String(item.value))"
        />
        <UBadge
          v-if="
            item.value !== 'add_tab' &&
            getTab(item.value)?.status === 'exited' &&
            getTab(item.value)?.exitCode != null
          "
          :label="String(getTab(item.value)?.exitCode)"
          color="neutral"
          variant="soft"
          size="xs"
        />
        <UButton
          v-if="item.value !== 'add_tab'"
          icon="i-lucide-x"
          size="2xs"
          variant="ghost"
          color="neutral"
          @click.stop="handleCloseTab(String(item.value))"
        />
      </template>

      <template
        v-for="tab in pane.tabs"
        #[tab.id]
        :key="tab.id"
      >
        <div
          class="absolute inset-0 w-full h-full"
          :class="{ 'opacity-60': tab.status === 'exited' }"
        >
          <TerminalTab
            :ref="(el) => setTabRef(tab.id, el)"
            :tab-id="tab.id"
          />
        </div>
      </template>

      <template #list-trailing>
        <UButton
          class="ml-auto"
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Close pane"
          @click="emit('close-pane')"
        />
      </template>
    </UTabs>

    <div
      v-else
      class="flex flex-col h-full"
    >
      <div class="flex items-center justify-end border-b border-default px-2 py-1 shrink-0">
        <div class="flex items-center gap-1">
          <UButton
            icon="i-lucide-plus"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="handleNewTerminal"
          />
        </div>
      </div>
      <div class="flex-1 flex items-center justify-center text-muted">
        <div class="text-center">
          <UIcon
            name="i-lucide-terminal"
            class="size-8 mx-auto mb-2 text-neutral-600"
          />
          <p class="text-xs">Click + to open a new terminal</p>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, nextTick } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type { TerminalTab as TerminalTabType } from '@renderer/types/terminal'
import { useAppStore } from '@renderer/stores/app'
import { useTerminalStore } from '@renderer/stores/terminal'
import TerminalTab from './TerminalTab.vue'

const props = defineProps<{
  paneId: string
}>()

const emit = defineEmits<{
  (e: 'close-pane'): void
}>()

const appStore = useAppStore()
const terminalStore = useTerminalStore()

const pane = computed(() => terminalStore.panes.find((p) => p.id === props.paneId))

const tabRefs = ref<Map<string, { focus: () => void }>>(new Map())
const renamingTabId = ref<string | null>(null)
const renameValue = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)

function setTabRef(id: string, el: unknown): void {
  if (el) {
    tabRefs.value.set(id, el as { focus: () => void })
  } else {
    tabRefs.value.delete(id)
  }
}

function getTab(id: string | number | undefined): TerminalTabType | undefined {
  if (id == null) return undefined
  return pane.value?.tabs.find((t) => t.id === String(id))
}

const tabItems = computed<TabsItem[]>(() => [
  ...(pane.value?.tabs ?? []).map((tab) => ({
    value: tab.id,
    label: '',
    slot: tab.id
  })),
  { value: 'add_tab', icon: 'i-lucide-plus', label: '' }
])

function handleNewTerminal(): void {
  const cwd = appStore.currentProject?.path ?? ''
  // Ensure the new tab opens in this pane by activating it first
  terminalStore.setActivePane(props.paneId)
  const id = terminalStore.openTab({ cwd })
  setTimeout(() => tabRefs.value.get(id)?.focus(), 0)
}

function handleCloseTab(id: string): void {
  terminalStore.closeTab(id)
  if (!pane.value || pane.value.tabs.length === 0) {
    emit('close-pane')
  }
}

function startRename(tabId: string): void {
  const tab = getTab(tabId)
  if (!tab) return
  renamingTabId.value = tabId
  renameValue.value = tab.manualTitle ?? tab.title
  nextTick(() => {
    renameInputRef.value?.focus()
    renameInputRef.value?.select()
  })
}

function commitRename(): void {
  if (renamingTabId.value && renameValue.value.trim()) {
    terminalStore.setManualTitle(renamingTabId.value, renameValue.value.trim())
  }
  renamingTabId.value = null
}

function showRemoteControl(tabId: string): void {
  const tab = getTab(tabId)
  if (tab?.remoteControlUrl) {
    terminalStore.requestShowRemoteControl(tab.remoteControlUrl)
  }
}

function onTabSelect(value: string | number): void {
  if (value === 'add_tab') {
    handleNewTerminal()
    return
  }
  terminalStore.setActive(String(value))
}
</script>
