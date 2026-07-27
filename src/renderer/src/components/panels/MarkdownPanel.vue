<template>
  <DockviewProviders>
    <div class="panel-body">
      <div class="flex flex-col h-full overflow-hidden">
        <!--
          `activation-mode="manual"`: Reka selects a tab on focus by default, so a
          stray focus on the strip would switch the open document. Click and
          enter/space select regardless of the mode.
        -->
        <UTabs
          v-if="specStore.tabs.length > 0"
          :items="tabItems"
          :model-value="specStore.activeTabId ?? undefined"
          :unmount-on-hide="false"
          activation-mode="manual"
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
            <UContextMenu
              :items="getMarkdownContextItems(tab)"
              class="absolute inset-0 w-full h-full flex flex-col relative"
            >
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
                <UTooltip
                  v-if="tab.filepath"
                  :text="tab.filepath"
                >
                  <div
                    class="flex items-center gap-1.5 px-3 py-1 border-b border-default text-xs text-dimmed truncate shrink-0"
                  >
                    <UIcon
                      name="i-lucide-file-text"
                      class="size-3 shrink-0"
                    />
                    <span class="truncate">{{ tab.filepath }}</span>
                  </div>
                </UTooltip>
                <UEditorDragHandle :editor="editor" />
                <UEditorSuggestionMenu
                  :editor="editor"
                  :items="suggestionItems"
                />
                <UEditorEmojiMenu
                  :editor="editor"
                  :items="emojiItems"
                />
                <!-- Selection-based drag handle: shown when text is selected in this tab -->
                <UTooltip
                  v-if="hasSelection && specStore.activeTabId === tab.id"
                  text="Drag selection to chat"
                >
                  <div
                    class="drag-handle-pill"
                    draggable="true"
                    @dragstart="(e) => handleDragStart(e, tab)"
                  >
                    <UIcon
                      name="i-lucide-grip-vertical"
                      class="size-3"
                    />
                    <span>Drag to chat</span>
                  </div>
                </UTooltip>
                <!-- Register selection listener on mount via editor instance -->
                <template v-if="editor">
                  {{ registerSelectionListener(editor, tab.id) }}
                </template>
              </UEditor>
            </UContextMenu>
          </template>
        </UTabs>

        <PanelEmpty
          v-else
          icon="i-lucide-file-text"
          title="Open a markdown file from the file explorer"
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
import type { Editor } from '@tiptap/core'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import SpecToolbar from '@renderer/components/SpecToolbar.vue'
import { useMarkdownStore } from '@renderer/stores/markdown'
import { useEditorMenuItems } from '@renderer/composables/useEditorMenuItems'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import type { ContextMenuItem } from '@nuxt/ui'
import type { MarkdownDoc } from '@renderer/types'

const specStore = useMarkdownStore()
const contextCardsStore = useContextCardsStore()
const { suggestionItems, emojiItems } = useEditorMenuItems()

const closeConfirmOpen = ref(false)
const tabToClose = ref<string | null>(null)

// Track whether the active editor has a non-empty text selection
const hasSelection = ref(false)
// Store reference to selected text for use in drag handler
const selectedText = ref('')
// Defer blur-based clearing so dragstart can fire first
let blurTimeout: ReturnType<typeof setTimeout> | undefined

// Keep track of registered editors to avoid duplicate listeners
const registeredEditors = new WeakSet<Editor>()

/**
 * Register a TipTap selectionUpdate listener on the editor instance.
 * Called reactively from the template when `editor` becomes available.
 * Returns undefined so the template expression renders nothing.
 */
function registerSelectionListener(editor: Editor, tabId: string): undefined {
  if (registeredEditors.has(editor)) return undefined
  registeredEditors.add(editor)

  editor.on('selectionUpdate', () => {
    // Only track selection state for the currently active tab
    if (specStore.activeTabId !== tabId) return
    const { selection } = editor.state
    if (selection.empty) {
      hasSelection.value = false
      selectedText.value = ''
    } else {
      const text = editor.state.doc.textBetween(selection.from, selection.to)
      hasSelection.value = text.length > 0
      selectedText.value = text
    }
  })

  // Clear selection indicator when focus leaves this editor
  // Deferred so a drag handle click can fire dragstart before we clear
  editor.on('blur', () => {
    clearTimeout(blurTimeout)
    blurTimeout = setTimeout(() => {
      if (specStore.activeTabId === tabId) {
        hasSelection.value = false
        selectedText.value = ''
      }
    }, 150)
  })

  return undefined
}

onMounted(() => {
  contextCardsStore.registerSelectionProvider('markdown', () => {
    const text = selectedText.value
    if (!text) return null
    const tab = specStore.activeTab
    if (!tab) return null
    return {
      id: crypto.randomUUID(),
      type: 'file',
      title: `${tab.filename || tab.title || 'Untitled'} (selection)`,
      summary: text.slice(0, 100),
      content: text,
      source: {
        panelId: 'markdown',
        metadata: { filePath: tab.filepath }
      },
      pinned: true,
      createdAt: Date.now()
    }
  })
})

onUnmounted(() => {
  contextCardsStore.unregisterSelectionProvider('markdown')
})

function pinSelectionToChat(tab: MarkdownDoc): void {
  const text = selectedText.value
  if (!text) return

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'file',
    title: `${tab.filename || tab.title || 'Untitled'} (selection)`,
    summary: text.slice(0, 100),
    content: text,
    source: {
      panelId: 'markdown',
      metadata: { filePath: tab.filepath }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getMarkdownContextItems(tab: MarkdownDoc): ContextMenuItem[][] {
  if (!hasSelection.value || specStore.activeTabId !== tab.id) return []
  return [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-lucide-pin',
        onSelect: () => pinSelectionToChat(tab)
      }
    ]
  ]
}

function handleDragStart(event: DragEvent, tab: MarkdownDoc): void {
  clearTimeout(blurTimeout)
  if (!event.dataTransfer) return

  const text = selectedText.value
  if (!text) return

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'file',
    title: `${tab.filename || tab.title || 'Untitled'} (selection)`,
    summary: text.slice(0, 100),
    content: text,
    source: {
      panelId: 'markdown',
      metadata: { filePath: tab.filepath }
    },
    pinned: true,
    createdAt: Date.now()
  }

  event.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  event.dataTransfer.setData('text/plain', text)
  event.dataTransfer.effectAllowed = 'copy'
}

const tabItems = computed<TabsItem[]>(() =>
  specStore.tabs.map((tab) => ({
    value: tab.id,
    label: (tab.filename || tab.title || 'Untitled') + (tab.isDirty ? ' ●' : ''),
    slot: tab.id
  }))
)

function onTabSelect(value: string | number): void {
  specStore.setActive(String(value))
  // Clear selection state when switching tabs
  hasSelection.value = false
  selectedText.value = ''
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

.drag-handle-pill {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.25rem 0.5rem;
  border-radius: 9999px;
  font-size: var(--type-size-micro);
  font-weight: 500;
  cursor: grab;
  user-select: none;
  background-color: var(--ui-color-primary-500, #6366f1);
  color: #fff;
  opacity: 0.9;
  transition: opacity 0.15s ease;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
}

.drag-handle-pill:hover {
  opacity: 1;
}

.drag-handle-pill:active {
  cursor: grabbing;
}
</style>
