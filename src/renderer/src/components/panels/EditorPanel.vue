<template>
  <DockviewProviders>
    <div
      class="flex size-full flex-col overflow-hidden"
      data-panel-body
    >
      <div class="flex flex-col h-full overflow-hidden">
        <!--
          `activation-mode="manual"`: Reka activates a tab on focus by default, so
          anything that lands focus on the strip silently switches the open file —
          and its roving-focus entry falls through to the trigger at index 0 when it
          cannot resolve the active one. Selection stays on click and enter/space,
          neither of which ever consulted the activation mode.
        -->
        <UTabs
          v-if="allTabs.length > 0"
          :items="tabItems"
          :model-value="instance?.activeTabId ?? undefined"
          :unmount-on-hide="false"
          activation-mode="manual"
          color="neutral"
          variant="link"
          size="xs"
          class="h-full min-h-0"
          :ui="PANEL_TABS_UI"
          @update:model-value="onTabSelect"
          @keydown.delete="onTabDeleteKey"
        >
          <template #trailing="{ item }">
            <TabCloseGlyph @close="onCloseTab(String(item.value))" />
          </template>

          <!-- Regular editor tabs -->
          <template
            v-for="tab in instance?.tabs ?? []"
            #[tab.id]
            :key="tab.id"
          >
            <div class="absolute inset-0 w-full h-full">
              <CodeTab :tab="tab" />
            </div>
          </template>

          <!-- Diff tabs -->
          <template
            v-for="tab in instance?.diffTabs ?? []"
            #[tab.id]
            :key="tab.id"
          >
            <div class="absolute inset-0 w-full h-full">
              <DiffTabComponent :tab="tab" />
            </div>
          </template>
        </UTabs>

        <EditorEmptyState
          v-else
          :instance-id="instanceId"
        />
      </div>

      <UModal
        v-model:open="closeConfirmOpen"
        title="Unsaved changes"
      >
        <template #body>
          <p class="text-sm text-muted">This file has unsaved changes. Close anyway?</p>
        </template>
        <template #footer>
          <div class="flex justify-end gap-2">
            <UButton
              label="Cancel"
              variant="ghost"
              color="neutral"
              @click="cancelClose"
            />
            <UButton
              label="Close"
              variant="soft"
              color="error"
              @click="confirmClose"
            />
          </div>
        </template>
      </UModal>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { useCodeStore, PRIMARY_EDITOR_INSTANCE_ID } from '@renderer/stores/code'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import CodeTab from '@renderer/components/code/CodeTab.vue'
import DiffTabComponent from '@renderer/components/code/DiffTab.vue'
import EditorEmptyState from '@renderer/components/code/EditorEmptyState.vue'
import DockviewProviders from './DockviewProviders.vue'
import { PANEL_TABS_UI, tabIdFromTrigger } from './_shared/panelTabs'
import TabCloseGlyph from './_shared/TabCloseGlyph.vue'
import { fileIcon } from '@renderer/utils/fileIcon'
import { useEditorDiskSync } from '@renderer/composables/useEditorDiskSync'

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

const codeStore = useCodeStore()
useEditorDiskSync()

const instanceId = computed(
  () => props.params?.params?.instanceId ?? props.params?.api?.id ?? PRIMARY_EDITOR_INSTANCE_ID
)

const instance = computed(() => codeStore.getInstance(instanceId.value))

let disposeActiveWatch: { dispose: () => void } | null = null

onMounted(() => {
  codeStore.ensureInstance(instanceId.value)
  const api = props.params?.api
  if (api?.onDidActiveChange) {
    disposeActiveWatch = api.onDidActiveChange((e) => {
      if (e.isActive) codeStore.setActiveInstance(instanceId.value)
    })
  } else {
    // No dockview api (a pop-out window): this is the only editor in its window,
    // so it must own the active instance. Otherwise a file opened here targets
    // the default `activeInstanceId` and lands in an instance nothing renders —
    // which for a popped-out split editor means the file silently never shows.
    codeStore.setActiveInstance(instanceId.value)
  }
})

const grid = useSpaceGrid()

onUnmounted(() => {
  disposeActiveWatch?.dispose()
  // An evicted or closing grid unmounts the panel of a space whose tabs stay.
  if (instanceId.value !== PRIMARY_EDITOR_INSTANCE_ID && !grid?.tearingDown) {
    codeStore.removeInstance(instanceId.value)
  }
})

const closeConfirmOpen = ref(false)
const tabToClose = ref<string | null>(null)
const tabToCloseKind = ref<'editor' | 'diff'>('editor')

const allTabs = computed(() => {
  const inst = instance.value
  if (!inst) return []
  return [...inst.tabs, ...inst.diffTabs]
})

const tabItems = computed<TabsItem[]>(() => {
  const inst = instance.value
  if (!inst) return []
  const items: TabsItem[] = inst.tabs.map((tab) => ({
    value: tab.id,
    label: tab.title + (tab.isDirty ? ' ●' : ''),
    // Same file-type glyph the explorer tree uses, as the tab's leading icon.
    icon: fileIcon(tab.filepath),
    slot: tab.id,
    // Avoid `italic` on preview tabs: clicking pins the tab and removing italic
    // alters glyph advance width, shifting neighboring tabs horizontally.
    ui: tab.preview ? ({ label: 'opacity-65' } as TabsItem['ui']) : undefined
  }))
  const trailing: TabsItem[] = []
  for (const tab of inst.diffTabs) {
    const item = {
      value: tab.id,
      label: `⟷ ${tab.title}`,
      icon: fileIcon(tab.filepath),
      slot: tab.id
    }
    // A review diff stands in for an editor tab, so it sits in that tab's slot.
    if (tab.review) items.splice(Math.min(tab.review.slot, items.length), 0, item)
    else trailing.push(item)
  }
  return [...items, ...trailing]
})

function onTabSelect(value: string | number): void {
  const id = String(value)
  const inst = instance.value
  if (!inst) return
  if (inst.diffTabs.some((t) => t.id === id)) {
    codeStore.setActiveDiff(id, instanceId.value)
    return
  }
  codeStore.setActive(id, instanceId.value)
  const tab = codeStore.getTab(id)
  if (tab?.preview) {
    codeStore.pinTab(id)
  }
  // Selecting a tab leaves the caret on the trigger button, so the file you just
  // switched to cannot be typed into until you click it. This fires only for a
  // deliberate selection — a click, or enter/space under manual activation — so
  // programmatic activation (an agent surfacing a file, a diff landing in the
  // background) still keeps its hands off the user's focus.
  codeStore.focusIn(id)
}

/** Delete on a focused tab closes it; keys typed in the editor never reach a trigger. */
function onTabDeleteKey(e: KeyboardEvent): void {
  const id = tabIdFromTrigger(
    e.target,
    allTabs.value.map((t) => t.id)
  )
  if (!id) return
  e.preventDefault()
  onCloseTab(id)
}

function onCloseTab(id: string): void {
  const diffTab = codeStore.getDiffTab(id)
  if (diffTab) {
    codeStore.closeDiffTab(id, instanceId.value)
    return
  }

  const tab = codeStore.getTab(id)
  if (!tab) return
  if (tab.isDirty) {
    tabToClose.value = id
    tabToCloseKind.value = 'editor'
    closeConfirmOpen.value = true
    return
  }
  codeStore.closeTab(id, instanceId.value)
}

function cancelClose(): void {
  closeConfirmOpen.value = false
  tabToClose.value = null
}

function confirmClose(): void {
  if (tabToClose.value) {
    if (tabToCloseKind.value === 'diff') {
      codeStore.closeDiffTab(tabToClose.value, instanceId.value)
    } else {
      codeStore.closeTab(tabToClose.value, instanceId.value)
    }
    tabToClose.value = null
  }
  closeConfirmOpen.value = false
}
</script>
