<template>
  <DockviewProviders>
    <div
      class="flex flex-col h-full overflow-hidden"
      tabindex="-1"
      data-tour-id="wiki"
      @keydown="onKeydown"
    >
      <template v-if="instance && instance.tabs.length > 0">
        <DocTabBar
          :tabs="docTabs"
          :active-tab-id="instance.activeTabId"
          default-icon="i-tabler-book-2"
          new-label="New wiki doc"
          @select="(id) => wikiStore.setActive(id, instanceId)"
          @close="onCloseTab"
          @new="() => wikiStore.newDoc(instanceId)"
        >
          <template #leading>
            <PanelScopeDeck
              v-model:open="deckOpen"
              :deck-id="instanceId"
              icon="i-tabler-compass"
              aria-label="Wiki Scope Deck"
              placeholder="Search wiki docs…"
              search-label="Docs"
              :recent-groups="deckGroups"
              :items="deckItems"
              :actions="deckActions"
              @open="openFromDeck"
            />
          </template>
        </DocTabBar>

        <WikiToolbar
          v-if="activeTab"
          :current-path="currentPath"
          :mode="activeTab.mode"
          :can-go-back="wikiStore.canGoBack(activeTab)"
          :can-go-forward="wikiStore.canGoForward(activeTab)"
          :is-dirty="activeTab.isDirty"
          :toc-visible="tocVisible"
          :meta-visible="metaVisible"
          @back="onBack"
          @forward="onForward"
          @save="onSave"
          @toggle-mode="activeTab && wikiStore.toggleMode(activeTab.id)"
          @toggle-toc="tocVisible = !tocVisible"
          @toggle-meta="metaVisible = !metaVisible"
          @open-search="onOpenSearch"
        />

        <div
          v-if="activeTab"
          class="flex-1 min-h-0 overflow-hidden"
        >
          <WikiReadView
            v-if="activeTab.mode === 'read'"
            :key="`read:${currentPath}`"
            :tab="activeTab"
            :show-toc="tocVisible"
            :show-meta="metaVisible"
            :show-backlinks="showBacklinks"
            :panel-active="isPanelActive"
            @navigate="onNavigate"
            @navigate-new-tab="onNavigateNewTab"
          />
          <WikiEditView
            v-else
            :key="`edit:${currentPath}`"
            :tab="activeTab"
          />
        </div>
      </template>

      <WikiEmptyState
        v-else
        :instance-id="instanceId"
      />
    </div>

    <WikiSearchPopover
      v-if="instanceId === wikiStore.activeInstanceId"
      v-model:open="searchOpen"
    />

    <UModal
      v-model:open="guardOpen"
      title="Unsaved changes"
    >
      <template #body>
        <p class="text-sm text-muted">
          This document has unsaved changes. Save them before continuing?
        </p>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            @click="resolveGuard('cancel')"
          />
          <UButton
            label="Discard"
            variant="soft"
            color="error"
            @click="resolveGuard('discard')"
          />
          <UButton
            label="Save"
            variant="solid"
            color="primary"
            @click="resolveGuard('save')"
          />
        </div>
      </template>
    </UModal>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useWikiStore, PRIMARY_WIKI_INSTANCE_ID } from '@renderer/stores/wiki'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { useSettingsStore } from '@renderer/stores/settings'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import DockviewProviders from '../DockviewProviders.vue'
import WikiEmptyState from './WikiEmptyState.vue'
import DocTabBar, { type DocTab } from '../_shared/DocTabBar.vue'
import PanelScopeDeck from '../_shared/PanelScopeDeck.vue'
import WikiToolbar from './WikiToolbar.vue'
import WikiReadView from './WikiReadView.vue'
import WikiEditView from './WikiEditView.vue'
import WikiSearchPopover from './WikiSearchPopover.vue'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { useWikiSearch } from '@renderer/composables/useWikiSearch'
import { useWikiDeckSource } from '@renderer/composables/useWikiDeckSource'

const props = defineProps<{
  params?: {
    api?: {
      id: string
      onDidActiveChange?: (cb: (e: { isActive: boolean }) => void) => { dispose: () => void }
    }
    params?: { instanceId?: string }
    containerApi?: unknown
  }
}>()

const wikiStore = useWikiStore()
const settingsStore = useSettingsStore()
const { resolve } = useShortcuts()
const { open: searchOpen, openSearch } = useWikiSearch()
const { historyRequest } = useWikiPanel()

const instanceId = computed(
  () => props.params?.params?.instanceId ?? props.params?.api?.id ?? PRIMARY_WIKI_INSTANCE_ID
)

const instance = computed(() => wikiStore.getInstance(instanceId.value))

const deckOpen = ref(false)
const {
  groups: deckGroups,
  items: deckItems,
  actions: deckActions,
  open: openFromDeck
} = useWikiDeckSource(
  () => instanceId.value,
  () => deckOpen.value
)

const docTabs = computed<DocTab[]>(
  () => instance.value?.tabs.map((t) => ({ id: t.id, title: t.title, dirty: t.isDirty })) ?? []
)

const activeTab = computed(() => {
  const inst = instance.value
  if (!inst || !inst.activeTabId) return null
  return inst.tabs.find((t) => t.id === inst.activeTabId) ?? null
})

const currentPath = computed(() => (activeTab.value ? wikiStore.currentPath(activeTab.value) : ''))

const tocVisible = ref<boolean>(settingsStore.get('wiki.showToc') as boolean)
const metaVisible = ref<boolean>(settingsStore.get('wiki.showMeta') as boolean)
const showBacklinks = computed(() => settingsStore.get('wiki.showBacklinks') as boolean)

// Whether this panel is the active Dockview tab in its group. Drives the read view's scroll
// restore: a tab switch detaches and re-attaches the panel DOM (resetting scroll) without
// unmounting, so the read view can't use a remount to know it became visible again.
const isPanelActive = ref(true)

let disposeActiveWatch: { dispose: () => void } | null = null

onMounted(() => {
  wikiStore.ensureInstance(instanceId.value)
  disposeActiveWatch =
    props.params?.api?.onDidActiveChange?.((e) => {
      isPanelActive.value = e.isActive
      if (e.isActive) wikiStore.setActiveInstance(instanceId.value)
    }) ?? null
})

const grid = useSpaceGrid()

onUnmounted(() => {
  disposeActiveWatch?.dispose()
  // An evicted or closing grid unmounts the panel of a space whose tabs stay.
  if (instanceId.value !== PRIMARY_WIKI_INSTANCE_ID && !grid?.tearingDown) {
    wikiStore.removeInstance(instanceId.value)
  }
})

type GuardChoice = 'save' | 'discard' | 'cancel'
const guardOpen = ref(false)
let guardResolve: ((v: GuardChoice) => void) | null = null

function askDiscard(): Promise<GuardChoice> {
  guardOpen.value = true
  return new Promise((res) => {
    guardResolve = res
  })
}

function resolveGuard(choice: GuardChoice): void {
  guardOpen.value = false
  guardResolve?.(choice)
  guardResolve = null
}

async function guarded(tabId: string, proceed: () => void): Promise<void> {
  const tab = wikiStore.getTab(tabId)
  if (!tab || !tab.isDirty) {
    proceed()
    return
  }
  const choice = await askDiscard()
  if (choice === 'cancel') return
  if (choice === 'save') {
    if (!(await wikiStore.runSave(tabId))) return
  }
  proceed()
}

function onBack(): void {
  const tab = activeTab.value
  if (tab && wikiStore.canGoBack(tab)) void guarded(tab.id, () => wikiStore.back(tab.id))
}

function onForward(): void {
  const tab = activeTab.value
  if (tab && wikiStore.canGoForward(tab)) void guarded(tab.id, () => wikiStore.forward(tab.id))
}

watch(
  historyRequest,
  (direction) => {
    if (!direction || instanceId.value !== wikiStore.activeInstanceId) return
    historyRequest.value = null
    if (direction === 'back') onBack()
    else onForward()
  },
  { immediate: true }
)

function onSave(): void {
  const tab = activeTab.value
  if (tab) void wikiStore.runSave(tab.id)
}

function onNavigate(path: string, title?: string): void {
  const tab = activeTab.value
  if (tab) void guarded(tab.id, () => wikiStore.navigate(tab.id, path, title))
}

function onNavigateNewTab(path: string, title?: string): void {
  wikiStore.openInNewTab({ path, title }, instanceId.value)
}

function onCloseTab(id: string): void {
  void guarded(id, () => wikiStore.closeTab(id, instanceId.value))
}

function onOpenSearch(): void {
  wikiStore.setActiveInstance(instanceId.value)
  openSearch()
}

function onKeydown(e: KeyboardEvent): void {
  if (!activeTab.value) return
  const backKey = resolve('wiki.back')
  if (backKey && matchesNuxtShortcut(e, backKey)) {
    e.preventDefault()
    onBack()
    return
  }
  const forwardKey = resolve('wiki.forward')
  if (forwardKey && matchesNuxtShortcut(e, forwardKey)) {
    e.preventDefault()
    onForward()
  }
}
</script>
