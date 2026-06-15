<template>
  <DockviewProviders>
    <div
      class="flex flex-col h-full overflow-hidden bg-default"
      tabindex="-1"
      @keydown="onKeydown"
    >
      <template v-if="wikiStore.tabs.length > 0">
        <WikiTabBar
          :tabs="wikiStore.tabs"
          :active-tab-id="wikiStore.activeTabId"
          @select="wikiStore.setActive"
          @close="onCloseTab"
          @new-doc="wikiStore.newDoc"
        />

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

      <WikiEmptyState v-else />
    </div>

    <WikiSearchPopover v-model:open="searchOpen" />

    <!-- Dirty-navigation guard: Save / Discard / Cancel -->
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
import { computed, ref } from 'vue'
import { useWikiStore } from '@renderer/stores/wiki'
import { useSettingsStore } from '@renderer/stores/settings'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import DockviewProviders from '../DockviewProviders.vue'
import WikiEmptyState from './WikiEmptyState.vue'
import WikiTabBar from './WikiTabBar.vue'
import WikiToolbar from './WikiToolbar.vue'
import WikiReadView from './WikiReadView.vue'
import WikiEditView from './WikiEditView.vue'
import WikiSearchPopover from './WikiSearchPopover.vue'
import { useWikiSearch } from '@renderer/composables/useWikiSearch'

const wikiStore = useWikiStore()
const settingsStore = useSettingsStore()
const { resolve } = useShortcuts()
const { open: searchOpen, openSearch } = useWikiSearch()

const activeTab = computed(() => wikiStore.activeTab)
const currentPath = computed(() => (activeTab.value ? wikiStore.currentPath(activeTab.value) : ''))

// Read-view TOC visibility — seeded from the setting, then a live toolbar
// override. Backlinks visibility is driven straight from the setting.
const tocVisible = ref<boolean>(settingsStore.get('wiki.showToc') as boolean)
const metaVisible = ref<boolean>(settingsStore.get('wiki.showMeta') as boolean)
const showBacklinks = computed(() => settingsStore.get('wiki.showBacklinks') as boolean)

// ── Dirty-navigation guard ────────────────────────────────────────────────
// Any action that would replace a dirty tab's in-flight edits (back/forward,
// wikilink navigate, close) routes through `guarded()`, which prompts
// Save/Discard/Cancel and calls the edit view's registered save handler.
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
    try {
      await wikiStore.runSave(tabId)
    } catch {
      return // save failed — keep the doc open and dirty
    }
  }
  proceed()
}

function onBack(): void {
  const tab = activeTab.value
  if (tab) void guarded(tab.id, () => wikiStore.back(tab.id))
}

function onForward(): void {
  const tab = activeTab.value
  if (tab) void guarded(tab.id, () => wikiStore.forward(tab.id))
}

function onSave(): void {
  const tab = activeTab.value
  if (tab) void wikiStore.runSave(tab.id)
}

function onNavigate(path: string, title?: string): void {
  const tab = activeTab.value
  if (tab) void guarded(tab.id, () => wikiStore.navigate(tab.id, path, title))
}

function onNavigateNewTab(path: string, title?: string): void {
  wikiStore.openInNewTab({ path, title })
}

function onCloseTab(id: string): void {
  void guarded(id, () => wikiStore.closeTab(id))
}

function onOpenSearch(): void {
  openSearch()
}

// ── Panel-scoped back/forward (Alt+Left / Alt+Right, rebindable) ───────────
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
