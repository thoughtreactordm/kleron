<template>
  <DockviewProviders>
    <div class="size-full overflow-hidden flex flex-col">
      <USplitter
        :key="splitterKey"
        :items="splitterItems"
        :auto-save-id="splitterKey"
        class="flex-1 min-h-0"
        :ui="{
          handle:
            'w-px bg-(--ui-border) hover:bg-primary data-[resize-handle-state=drag]:bg-primary'
        }"
      >
        <template #navigator>
          <PanelEmpty
            icon="i-lucide-folder-tree"
            title="Navigator"
            description="Pinned folders, recent docs and loose tabs will live here."
          />
        </template>

        <template #toc>
          <PanelEmpty
            icon="i-lucide-list-tree"
            title="Contents"
            description="The open doc's headings will live here."
          />
        </template>

        <template #editor>
          <!--
          `activation-mode="manual"`: Reka selects a tab on focus by default, so a
          stray focus on the strip would switch the open document. Click and
          enter/space select regardless of the mode.
        -->
          <UTabs
            v-if="proseStore.tabs.length > 0"
            :items="tabItems"
            :model-value="proseStore.activeTabId ?? undefined"
            :unmount-on-hide="false"
            activation-mode="manual"
            color="neutral"
            variant="link"
            size="xs"
            class="h-full min-h-0"
            :ui="PANEL_TABS_UI"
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
              v-for="tab in proseStore.tabs"
              #[tab.id]
              :key="tab.id"
            >
              <UContextMenu
                :items="getProseContextItems(tab)"
                class="absolute inset-0 w-full h-full flex flex-col relative"
              >
                <UEditor
                  v-slot="{ editor }"
                  :model-value="tab.content"
                  content-type="markdown"
                  placeholder="Write… (type / for commands, : for emoji)"
                  class="flex-1 min-h-0 flex flex-col"
                  :ui="{ content: 'overflow-y-auto' }"
                  @update:model-value="(v: string) => proseStore.updateContent(tab.id, v)"
                >
                  <ProseToolbar :editor="editor" />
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
                    v-if="hasSelection && proseStore.activeTabId === tab.id"
                    text="Drag selection to chat"
                  >
                    <div
                      class="absolute top-2 right-2 z-10 flex items-center gap-1 px-2 py-1 rounded-full type-micro font-medium cursor-grab active:cursor-grabbing select-none bg-primary text-inverted opacity-90 hover:opacity-100 transition-opacity shadow-sm"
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
            icon="i-lucide-feather"
            title="Open a markdown file from the file explorer"
          />
        </template>
      </USplitter>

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
import type { SplitterItem, TabsItem } from '@nuxt/ui'
import type { Editor } from '@tiptap/core'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import ProseToolbar from './prose/ProseToolbar.vue'
import { useProseStore } from '@renderer/stores/prose'
import { useEditorMenuItems } from '@renderer/composables/useEditorMenuItems'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import { PANEL_TABS_UI } from './_shared/panelTabs'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ContextMenuItem } from '@nuxt/ui'
import type { MarkdownDoc } from '@renderer/types'

const proseStore = useProseStore()
const contextCardsStore = useContextCardsStore()
const settingsStore = useSettingsStore()
const { suggestionItems, emojiItems } = useEditorMenuItems()

// Three columns: navigator rail · editor · contents rail. Either rail can be
// turned off in settings, or collapsed by dragging its divider to the edge.
const showNavigator = computed(() => settingsStore.get('prose.rails.navigator') as boolean)
const showToc = computed(() => settingsStore.get('prose.rails.toc') as boolean)

const RAIL = 'flex-col min-w-0 overflow-hidden bg-muted/30'
const splitterItems = computed<SplitterItem[]>(() => [
  ...(showNavigator.value
    ? [
        {
          id: 'navigator',
          slot: 'navigator',
          order: 1,
          defaultSize: 20,
          minSize: 12,
          maxSize: 40,
          collapsible: true,
          collapsedSize: 0,
          class: RAIL
        }
      ]
    : []),
  {
    id: 'editor',
    slot: 'editor',
    order: 2,
    minSize: 30,
    class: 'flex-col min-w-0 min-h-0 overflow-hidden'
  },
  ...(showToc.value
    ? [
        {
          id: 'toc',
          slot: 'toc',
          order: 3,
          defaultSize: 18,
          minSize: 10,
          maxSize: 35,
          collapsible: true,
          collapsedSize: 0,
          class: RAIL
        }
      ]
    : [])
])
// Saved sizes are keyed by which rails are shown, so turning a rail off and
// on again restores the widths that layout last had.
const splitterKey = computed(
  () => `prose-rails:${showNavigator.value ? 'n' : ''}${showToc.value ? 't' : ''}`
)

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
    if (proseStore.activeTabId !== tabId) return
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
      if (proseStore.activeTabId === tabId) {
        hasSelection.value = false
        selectedText.value = ''
      }
    }, 150)
  })

  return undefined
}

onMounted(() => {
  contextCardsStore.registerSelectionProvider('prose', () => {
    const text = selectedText.value
    if (!text) return null
    const tab = proseStore.activeTab
    if (!tab) return null
    return {
      id: crypto.randomUUID(),
      type: 'file',
      title: `${tab.filename || tab.title || 'Untitled'} (selection)`,
      summary: text.slice(0, 100),
      content: text,
      source: {
        panelId: 'prose',
        metadata: { filePath: tab.filepath }
      },
      pinned: true,
      createdAt: Date.now()
    }
  })
})

onUnmounted(() => {
  contextCardsStore.unregisterSelectionProvider('prose')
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
      panelId: 'prose',
      metadata: { filePath: tab.filepath }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

function getProseContextItems(tab: MarkdownDoc): ContextMenuItem[][] {
  if (!hasSelection.value || proseStore.activeTabId !== tab.id) return []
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
      panelId: 'prose',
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
  proseStore.tabs.map((tab) => ({
    value: tab.id,
    label: (tab.filename || tab.title || 'Untitled') + (tab.isDirty ? ' ●' : ''),
    slot: tab.id
  }))
)

function onTabSelect(value: string | number): void {
  proseStore.setActive(String(value))
  // Clear selection state when switching tabs
  hasSelection.value = false
  selectedText.value = ''
}

function onCloseTab(id: string): void {
  const tab = proseStore.getTab(id)
  if (!tab) return

  if (tab.isDirty) {
    tabToClose.value = id
    closeConfirmOpen.value = true
    return
  }

  proseStore.closeTab(id)
}

function cancelClose(): void {
  closeConfirmOpen.value = false
  tabToClose.value = null
}

function confirmClose(): void {
  if (tabToClose.value) {
    proseStore.closeTab(tabToClose.value)
    tabToClose.value = null
  }
  closeConfirmOpen.value = false
}
</script>
