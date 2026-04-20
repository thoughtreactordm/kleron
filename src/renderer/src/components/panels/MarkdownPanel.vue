<template>
  <DockviewProviders>
    <div class="panel-body">
      <div class="flex flex-col h-full overflow-hidden">
        <UTabs
          v-if="specStore.tabs.length > 0"
          :items="tabItems"
          :model-value="specStore.activeTabId ?? undefined"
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

          <template
            v-for="tab in specStore.tabs"
            #[tab.id]
            :key="tab.id"
          >
            <div class="absolute inset-0 w-full h-full flex flex-col">
              <UEditor
                v-slot="{ editor }"
                :model-value="tab.content"
                content-type="markdown"
                placeholder="Write your spec... (type / for commands, : for emoji)"
                class="flex-1 min-h-0 flex flex-col"
                :ui="{ content: 'overflow-y-auto' }"
                @update:model-value="(v: string) => specStore.updateContent(tab.id, v)"
              >
                <SpecToolbar :editor="editor" />
                <div
                  v-if="tab.filepath"
                  class="flex items-center gap-1.5 px-3 py-1 border-b border-default text-xs text-dimmed truncate shrink-0"
                  :title="tab.filepath"
                >
                  <UIcon
                    name="i-lucide-file-text"
                    class="size-3 shrink-0"
                  />
                  <span class="truncate">{{ tab.filepath }}</span>
                </div>
                <UEditorDragHandle :editor="editor" />
                <UEditorSuggestionMenu
                  :editor="editor"
                  :items="suggestionItems"
                />
                <UEditorEmojiMenu
                  :editor="editor"
                  :items="emojiItems"
                />
              </UEditor>
            </div>
          </template>
        </UTabs>

        <div
          v-else
          class="flex flex-1 items-center justify-center"
        >
          <div class="text-center text-muted">
            <UIcon
              name="i-lucide-file-text"
              class="mx-auto mb-3 size-10 text-neutral-600"
            />
            <p class="text-sm">Open a markdown file from the file explorer</p>
          </div>
        </div>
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
import { computed, ref } from 'vue'
import SpecToolbar from '@renderer/components/SpecToolbar.vue'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useEditorMenuItems } from '@renderer/composables/useEditorMenuItems'
import DockviewProviders from './DockviewProviders.vue'

const specStore = useMarkdownStore()
const { suggestionItems, emojiItems } = useEditorMenuItems()

const closeConfirmOpen = ref(false)
const tabToClose = ref<string | null>(null)

const tabItems = computed<TabsItem[]>(() =>
  specStore.tabs.map((tab) => ({
    value: tab.id,
    label: (tab.filename || tab.title || 'Untitled') + (tab.isDirty ? ' ●' : ''),
    slot: tab.id
  }))
)

function onTabSelect(value: string | number): void {
  specStore.setActive(String(value))
}

function onCloseTab(id: string): void {
  const tab = specStore.getTab(id)
  if (!tab) return

  if (tab.isDirty) {
    tabToClose.value = id
    closeConfirmOpen.value = true
    return
  }

  specStore.closeTab(id)
}

function cancelClose(): void {
  closeConfirmOpen.value = false
  tabToClose.value = null
}

function confirmClose(): void {
  if (tabToClose.value) {
    specStore.closeTab(tabToClose.value)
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
