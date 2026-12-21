<template>
  <section
    id="terminal-panel"
    class="flex flex-col h-full overflow-hidden bg-elevated dark:bg-neutral-950/40 font-mono text-sm"
  >
    <!-- The strip draws the line; the tablist inside holds terminal tabs only.
         New terminal, the active tab's remote control, the group tools and
         Close pane sit beside it, not in it: a tablist may only own tabs, and
         nothing focusable may sit inside a tab. -->
    <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- drop zone only -->
    <div
      v-if="pane && pane.tabs.length > 0"
      class="flex shrink-0 items-stretch border-b border-default"
      @dragover="onTabBarDragOver"
      @drop="onTabBarDrop"
    >
      <!--
        `activation-mode="manual"`: Reka selects a tab on focus by default, which
        lets a stray focus on the strip switch the running terminal out from under
        the user. Click and enter/space select regardless of the mode. F2 renames
        and Delete closes the focused tab.
      -->
      <UTabs
        :items="tabItems"
        :model-value="pane.activeTabId ?? undefined"
        :content="false"
        activation-mode="manual"
        color="neutral"
        variant="link"
        size="xs"
        class="min-w-0"
        :ui="PANEL_TABS_UI_IN_STRIP"
        @update:model-value="onTabSelect"
        @keydown.f2="onTabF2"
        @keydown.delete="onTabDeleteKey"
      >
        <template #leading="{ item }">
          <UTooltip
            v-if="getTab(item.value)?.status === 'pending'"
            text="Not started — pick a folder, then start"
          >
            <UIcon
              name="i-tabler-folder-cog"
              class="size-3 text-muted mr-0.5 shrink-0"
            />
          </UTooltip>
          <UTooltip
            v-else-if="getTab(item.value)?.log"
            text="Check run log (read-only)"
          >
            <UIcon
              name="i-tabler-shield-check"
              class="size-3 text-muted mr-0.5 shrink-0"
            />
          </UTooltip>
          <input
            v-if="renamingTabId === item.value"
            ref="renameInputRef"
            v-model="renameValue"
            aria-label="Terminal name"
            class="bg-transparent border-b border-primary/50 text-sm font-mono w-20 focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary"
            @keydown.enter.stop="commitRename"
            @keydown.escape.stop="renamingTabId = null"
            @blur="commitRename"
            @click.stop
            @dblclick.stop
          />
          <!-- eslint-disable-next-line kleron-a11y/no-static-element-interactions -- mouse shortcut; F2 on the tab strip is the keyboard path -->
          <span
            v-else
            class="cursor-text select-none truncate min-w-0"
            draggable="true"
            @dragstart="onTabDragStart($event, String(item.value))"
            @dblclick.stop="startRename(String(item.value))"
            >{{ getTab(item.value)?.title ?? item.label }}</span
          >
        </template>
        <template #trailing="{ item }">
          <UBadge
            v-if="getTab(item.value)?.status === 'exited' && getTab(item.value)?.exitCode != null"
            :label="String(getTab(item.value)?.exitCode)"
            color="neutral"
            variant="soft"
            size="xs"
          />
          <TabCloseGlyph
            title="Close terminal (Delete)"
            @close="handleCloseTab(String(item.value))"
          />
        </template>
      </UTabs>
      <IconButton
        label="New terminal"
        icon="i-tabler-plus"
        size="xs"
        variant="ghost"
        color="neutral"
        class="self-center ml-0.5"
        @click="handleNewTerminal"
      />
      <!-- Group tools (new panel, split) from TerminalPaneGroup share the
           strip, so tabs and tools sit in one bar. -->
      <div class="ml-auto flex items-center gap-1 self-center pe-1">
        <IconButton
          v-if="activeTab?.remoteControlUrl"
          label="Show remote control QR code"
          icon="i-tabler-world"
          size="xs"
          variant="ghost"
          color="primary"
          @click="showRemoteControl(activeTab.id)"
        />
        <slot name="tools" />
        <IconButton
          label="Close pane"
          icon="i-tabler-x"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="emit('close-pane')"
        />
      </div>
    </div>

    <!-- Persistent terminal containers — rendered OUTSIDE UTabs (content=false)
         so each xterm container is always a normal element in this component's
         DOM, never subject to how UTabs lazily mounts per-item content slots
         (which left every tab after the first with no container). Only the
         pane's active tab is shown; the rest stay mounted but display:none. -->
    <div
      v-if="pane && pane.tabs.length > 0"
      class="flex-1 min-h-0 relative"
    >
      <div
        v-for="tab in pane.tabs"
        v-show="tab.id === pane.activeTabId"
        :key="tab.id"
        class="absolute inset-0 w-full h-full"
        :class="{ 'opacity-60': tab.status === 'exited' }"
      >
        <TerminalTab
          :ref="(el) => setTabRef(tab.id, el)"
          :tab-id="tab.id"
        />
      </div>
    </div>

    <div
      v-else
      class="flex flex-col h-full"
    >
      <PanelHeader>
        <div class="ml-auto flex items-center gap-1">
          <IconButton
            label="New terminal"
            icon="i-tabler-plus"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="handleNewTerminal"
          />
          <slot name="tools" />
        </div>
      </PanelHeader>
      <div class="flex-1 flex items-center justify-center text-muted">
        <div class="text-center">
          <UIcon
            name="i-tabler-terminal-2"
            class="size-8 mx-auto mb-2 text-muted"
          />
          <p class="text-xs">Click + to open a new terminal</p>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { ref, computed, nextTick } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type { TerminalTab as TerminalTabType } from '@renderer/types/terminal'
import { useTerminalStore } from '@renderer/stores/terminal'
import { TERMINAL_TAB_MIME, type TerminalTabDragPayload } from '@shared/terminalDnd'
import TerminalTab from './TerminalTab.vue'
import PanelHeader from './panels/_shared/PanelHeader.vue'
import { PANEL_TABS_UI_IN_STRIP, tabIdFromTrigger } from './panels/_shared/panelTabs'
import TabCloseGlyph from './panels/_shared/TabCloseGlyph.vue'

const props = defineProps<{
  groupId: string
  paneId: string
}>()

const emit = defineEmits<{
  (e: 'close-pane'): void
}>()

const terminalStore = useTerminalStore()

const pane = computed(() =>
  terminalStore.getGroup(props.groupId)?.panes.find((p) => p.id === props.paneId)
)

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

const tabItems = computed<TabsItem[]>(() =>
  (pane.value?.tabs ?? []).map((tab) => ({ value: tab.id, label: '', slot: tab.id }))
)

const activeTab = computed(() => getTab(pane.value?.activeTabId ?? undefined))

/** The focused tab's id, for keys pressed on the strip. */
function focusedTabId(e: KeyboardEvent): string | null {
  return tabIdFromTrigger(
    e.target,
    (pane.value?.tabs ?? []).map((t) => t.id)
  )
}

function onTabF2(e: KeyboardEvent): void {
  if (renamingTabId.value) return
  const id = focusedTabId(e) ?? pane.value?.activeTabId
  if (!id) return
  e.preventDefault()
  startRename(id)
}

function onTabDeleteKey(e: KeyboardEvent): void {
  const id = focusedTabId(e)
  if (!id) return
  e.preventDefault()
  handleCloseTab(id)
}

function handleNewTerminal(): void {
  // Opens in the active repo (per terminal.defaultCwd) and stays pending so the
  // cwd is retargetable before the shell starts (WS19-14).
  const cwd = terminalStore.resolveNewTerminalCwd()
  // Ensure the new tab opens in this pane by activating it first
  terminalStore.setActivePane(props.groupId, props.paneId)
  const id = terminalStore.openTab({ cwd, groupId: props.groupId, pending: true })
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
  terminalStore.setActive(String(value))
}

// ── Tab drag-and-drop (move a tab between panes/panels, PTY kept alive) ──────

function onTabDragStart(e: DragEvent, tabId: string): void {
  if (!e.dataTransfer) return
  const payload: TerminalTabDragPayload = {
    tabId,
    fromGroupId: props.groupId,
    fromPaneId: props.paneId
  }
  e.dataTransfer.setData(TERMINAL_TAB_MIME, JSON.stringify(payload))
  e.dataTransfer.effectAllowed = 'move'
}

function onTabBarDragOver(e: DragEvent): void {
  if (e.dataTransfer?.types.includes(TERMINAL_TAB_MIME)) {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
  }
}

function onTabBarDrop(e: DragEvent): void {
  const raw = e.dataTransfer?.getData(TERMINAL_TAB_MIME)
  if (!raw) return
  e.preventDefault()
  // Stop Dockview's own drop handler from also firing for this tab-bar drop
  e.stopPropagation()
  let payload: TerminalTabDragPayload
  try {
    payload = JSON.parse(raw) as TerminalTabDragPayload
  } catch {
    return
  }
  if (payload.fromGroupId === props.groupId && payload.fromPaneId === props.paneId) return
  terminalStore.moveTab(payload.tabId, props.groupId, props.paneId)
}
</script>
