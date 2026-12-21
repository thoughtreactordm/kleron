<template>
  <DockviewProviders>
    <div
      class="size-full overflow-hidden flex flex-col"
      @keydown="onKeydown"
      @focusout="onFocusOut"
    >
      <USplitter
        ref="splitterRef"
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
          <ProseNavigator />
        </template>

        <template #toc>
          <!-- Source mode has no heading elements, so its headings come from the text -->
          <DocToc
            v-if="sourceToc"
            class="flex-1 min-h-0"
            :container="null"
            :headings="sourceToc.headings"
            :active="sourceToc.active"
            :rebuild-key="0"
            @navigate="goToSourceHeading"
          />
          <DocToc
            v-else-if="tocTarget"
            class="flex-1 min-h-0"
            :container="tocTarget.container"
            :scroll-root="tocTarget.scrollRoot"
            :rebuild-key="tocKey"
          />
          <PanelEmpty
            v-else
            icon="i-tabler-list-tree"
            title="Contents"
            description="The open doc's headings show here."
          />
        </template>

        <template #editor>
          <div class="flex flex-col h-full min-h-0">
            <!-- Shown even with no docs open, so the rail toggles stay reachable -->
            <DocTabBar
              :tabs="docTabs"
              :active-tab-id="proseStore.activeTabId"
              new-label="New document"
              @select="onTabSelect"
              @close="onCloseTab"
              @new="proseStore.newDoc()"
            >
              <template
                v-if="showNavigator"
                #leading
              >
                <UTooltip :text="railLabel('navigator')">
                  <UButton
                    :icon="
                      railCollapsed('navigator')
                        ? 'i-tabler-layout-sidebar-left-expand'
                        : 'i-tabler-layout-sidebar-left-collapse'
                    "
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    class="self-center mr-0.5"
                    :aria-label="railLabel('navigator')"
                    @click="toggleRail('navigator')"
                  />
                </UTooltip>
              </template>
              <template
                v-if="showToc"
                #trailing
              >
                <UTooltip :text="railLabel('toc')">
                  <UButton
                    :icon="
                      railCollapsed('toc')
                        ? 'i-tabler-layout-sidebar-right-expand'
                        : 'i-tabler-layout-sidebar-right-collapse'
                    "
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    :aria-label="railLabel('toc')"
                    @click="toggleRail('toc')"
                  />
                </UTooltip>
              </template>
            </DocTabBar>

            <!-- Every tab's editor stays mounted so undo history and scroll survive a tab switch (a mode switch remounts) -->
            <div
              v-for="tab in proseStore.tabs"
              v-show="tab.id === proseStore.activeTabId"
              :key="tab.id"
              class="relative flex-1 min-h-0 flex flex-col"
            >
              <UTooltip
                v-if="tab.filepath"
                :text="tab.filepath"
              >
                <div
                  class="flex items-center gap-1.5 px-3 py-1 border-b border-default text-xs text-dimmed truncate shrink-0"
                >
                  <UIcon
                    name="i-tabler-file-text"
                    class="size-3 shrink-0"
                  />
                  <span class="truncate">{{ tab.filepath }}</span>
                </div>
              </UTooltip>

              <ProseDiskAlert :tab="tab" />

              <template v-if="tab.mode === 'source'">
                <ProseToolbar
                  :tab="tab"
                  @save="saveTab(tab.id)"
                />
                <UAlert
                  v-if="tab.fidelity.kind === 'loss'"
                  color="warning"
                  variant="subtle"
                  icon="i-tabler-alert-triangle"
                  orientation="horizontal"
                  title="Opened as markdown source"
                  :description="`The visual editor would drop or rewrite: ${tab.fidelity.lost.join(', ')}. Editing here keeps the file exactly as written.`"
                  :actions="[
                    {
                      label: 'Edit in WYSIWYG anyway',
                      color: 'warning',
                      variant: 'outline',
                      size: 'xs',
                      onClick: () => proseStore.setMode(tab.id, 'wysiwyg', true)
                    }
                  ]"
                  class="rounded-none shrink-0"
                />
                <MarkdownEditor
                  :ref="(el) => setSourceEditor(tab.id, el)"
                  class="flex-1 min-h-0"
                  :model-value="tab.content"
                  @update:model-value="(v: string) => proseStore.updateContent(tab.id, v)"
                  @save="saveTab(tab.id)"
                  @paste.capture="
                    (e: ClipboardEvent) => onSourcePaste(tab.id, sourceView(tab.id), e)
                  "
                  @drop.capture="(e: DragEvent) => onSourceDrop(tab.id, sourceView(tab.id), e)"
                />
              </template>

              <UContextMenu
                v-else
                :items="getProseContextItems(tab)"
                class="flex-1 min-h-0 w-full flex flex-col relative"
              >
                <!-- Fed the guard's serialization, which only changes when the guard re-runs, so edits never reload the editor -->
                <UEditor
                  v-slot="{ editor }"
                  :model-value="tab.wysiwygBody"
                  content-type="markdown"
                  :markdown="PROSE_MARKDOWN_OPTIONS"
                  :image="false"
                  :extensions="extensionsFor(tab.id)"
                  :handlers="handlersFor(tab.id)"
                  placeholder="Write… (type / for commands, : for emoji)"
                  class="flex-1 min-h-0 flex flex-col"
                  :ui="{ content: 'overflow-y-auto' }"
                  @update:model-value="(v: string) => proseStore.updateFromWysiwyg(tab.id, v)"
                >
                  <ProseToolbar
                    :tab="tab"
                    :editor="editor"
                    @save="saveTab(tab.id)"
                  />
                  <ProseProperties :tab="tab" />
                  <ProseBlockHandle
                    :editor="editor"
                    :tab="tab"
                  />
                  <UEditorSuggestionMenu
                    :editor="editor"
                    :items="slashItems"
                  />
                  <ProseAiMenu
                    v-if="aiEnabled && editor"
                    :editor="editor"
                    :tab-id="tab.id"
                    :doc-name="docNameOf(tab.id)"
                  />
                  <ProseTableMenu
                    v-if="editor"
                    :editor="editor"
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
                        name="i-tabler-grip-vertical"
                        class="size-3"
                      />
                      <span>Drag to chat</span>
                    </div>
                  </UTooltip>
                  <!-- Register selection + TOC listeners on mount via editor instance -->
                  <template v-if="editor">
                    {{ registerEditor(editor, tab.id) }}
                  </template>
                </UEditor>
                <ProseAiSuggestion :tab-id="tab.id" />
              </UContextMenu>
            </div>

            <PanelEmpty
              v-if="proseStore.tabs.length === 0"
              icon="i-tabler-feather"
              title="Open a markdown file from the file explorer"
            />
          </div>
        </template>
      </USplitter>

      <ProseSaveToModal />
      <ProsePromoteModal />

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
import type { SplitterItem } from '@nuxt/ui'
import type { Editor, Extensions } from '@tiptap/core'
import { EditorView } from '@codemirror/view'
import { computed, ref, watch, onMounted, onUnmounted } from 'vue'
import ProseToolbar from './prose/ProseToolbar.vue'
import ProseNavigator from './prose/ProseNavigator.vue'
import ProseProperties from './prose/ProseProperties.vue'
import ProseSaveToModal from './prose/ProseSaveToModal.vue'
import ProsePromoteModal from './prose/ProsePromoteModal.vue'
import ProseDiskAlert from './prose/ProseDiskAlert.vue'
import ProseBlockHandle from './prose/ProseBlockHandle.vue'
import ProseAiMenu from './prose/ProseAiMenu.vue'
import ProseAiSuggestion from './prose/ProseAiSuggestion.vue'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import { registerProseFidelityChecker, useProseStore } from '@renderer/stores/prose'
import { useProseFiles } from '@renderer/composables/useProseFiles'
import { useProseSync } from '@renderer/composables/useProseSync'
import { useProseImages } from '@renderer/composables/useProseImages'
import { useShortcuts } from '@renderer/composables/useShortcuts'
import { matchesNuxtShortcut } from '@renderer/utils/shortcutMatch'
import { notifyError } from '@renderer/utils/notifyError'
import {
  checkFidelity,
  PROSE_EXTENSIONS,
  PROSE_MARKDOWN_OPTIONS
} from '@renderer/utils/proseFidelity'
import { moveBlock } from '@renderer/utils/proseBlocks'
import { markdownHeadings } from '@renderer/utils/markdownHeadings'
import { findDocMatch } from '@renderer/utils/proseMatch'
import { firstTextMatch } from '@shared/textSearch'
import {
  PROSE_AI_HANDLER,
  PROSE_RICH_BLOCK_HANDLER,
  useEditorMenuItems,
  type ProseRichBlock
} from '@renderer/composables/useEditorMenuItems'
import { withRichBlockViews } from './prose/proseRichBlockViews'
import ProseTableMenu from './prose/ProseTableMenu.vue'
import { proseAiExtension, startProseAi } from '@renderer/composables/useProseAi'
import { PROSE_AI_ICONS, PROSE_AI_LABELS } from '@renderer/utils/proseAi'
import { PROSE_AI_ACTIONS, type ProseAiAction } from '@shared/prose'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import DocTabBar, { type DocTab } from './_shared/DocTabBar.vue'
import DocToc from './_shared/DocToc.vue'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ContextMenuItem, EditorCustomHandlers } from '@nuxt/ui'
import type { MarkdownDoc } from '@renderer/types'

registerProseFidelityChecker(checkFidelity)
const proseStore = useProseStore()
const contextCardsStore = useContextCardsStore()
const settingsStore = useSettingsStore()
const { suggestionItems, richBlockItems, emojiItems, aiItems } = useEditorMenuItems()
const { saveDoc } = useProseFiles()
const { resolve } = useShortcuts()
const toast = useToast()

async function saveTab(id: string): Promise<void> {
  try {
    // An untitled tab opens Save to… instead, which reports its own result.
    if (!(await saveDoc(id))) return
    toast.add({ title: 'Saved', color: 'success', icon: 'i-tabler-check' })
  } catch (err) {
    notifyError({
      title: 'Save failed',
      description: `${err instanceof Error ? err.message : 'Unknown error'}. Check the file is writable, then save again.`,
      actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: () => saveTab(id) }]
    })
  }
}

// ── Images (WS27-13) ───────────────────────────────────────────────────────
// UEditor's own Image is swapped for one bound to the tab, so relative images
// resolve against the doc's folder and paste/drop store into its assets/.

const { imageExtension, onSourcePaste, onSourceDrop } = useProseImages()
const extensionsByTab = new Map<string, Extensions>()

function extensionsFor(tabId: string): Extensions {
  let extensions = extensionsByTab.get(tabId)
  if (!extensions) {
    extensions = [
      ...withRichBlockViews(PROSE_EXTENSIONS),
      imageExtension(tabId),
      proseAiExtension(tabId)
    ]
    extensionsByTab.set(tabId, extensions)
  }
  return extensions
}

// ── Inline AI actions (WS27-14) ────────────────────────────────────────────
// Bubble menu, slash items and the context menu all start a run through
// useProseAi; the suggestion renders in the editor until accepted or rejected.

const aiEnabled = computed(() => settingsStore.get('prose.ai.enabled') as boolean)
const slashItems = computed(() => {
  const items = [...suggestionItems, richBlockItems]
  return aiEnabled.value ? [...items, aiItems] : items
})

/** What each rich block slash item inserts (WS27-17). */
const RICH_BLOCK_INSERTS: Record<
  ProseRichBlock,
  (chain: ReturnType<Editor['chain']>) => ReturnType<Editor['chain']>
> = {
  table: (c) => c.insertTable({ rows: 3, cols: 3 }),
  callout: (c) => c.setCallout('note'),
  mathBlock: (c) => c.insertMath('block'),
  mathInline: (c) => c.insertMath('inline'),
  mermaid: (c) => c.setCodeBlock({ language: 'mermaid' })
}

function docNameOf(tabId: string): string | undefined {
  const tab = proseStore.getTab(tabId)
  return tab ? tab.filename || tab.title || undefined : undefined
}

function runAi(tabId: string, editor: Editor, action: ProseAiAction): void {
  startProseAi(tabId, editor, action, { docName: docNameOf(tabId) })
}

const handlersByTab = new Map<string, EditorCustomHandlers>()

/** The slash menu's AI items run through this handler kind (see `useEditorMenuItems`). */
function handlersFor(tabId: string): EditorCustomHandlers {
  let handlers = handlersByTab.get(tabId)
  if (!handlers) {
    handlers = {
      [PROSE_AI_HANDLER]: {
        canExecute: () => aiEnabled.value,
        isActive: () => false,
        execute: (editor: Editor, item: { action: ProseAiAction }) => {
          runAi(tabId, editor, item.action)
          return editor.chain()
        }
      },
      [PROSE_RICH_BLOCK_HANDLER]: {
        canExecute: () => true,
        isActive: () => false,
        execute: (editor: Editor, item: { block: ProseRichBlock }) =>
          RICH_BLOCK_INSERTS[item.block](editor.chain().focus())
      }
    }
    handlersByTab.set(tabId, handlers)
  }
  return handlers
}

function sourceView(tabId: string): EditorView | null {
  return sourceEditors.get(tabId)?.getEditor() ?? null
}

// ── Autosave and live reload (WS27-11) ─────────────────────────────────────

const { flush: flushAutosave } = useProseSync(preserveView)

/** Autosave when focus leaves the panel, not on moves within it. */
function onFocusOut(e: FocusEvent): void {
  const next = e.relatedTarget as Node | null
  if (next && (e.currentTarget as HTMLElement).contains(next)) return
  void flushAutosave()
}

/**
 * Snapshot a tab's cursor and scroll before an outside edit reloads it, and
 * return what puts them back, clamped to the new text. A reload that switched
 * the tab to source mode has a new editor, so there is nothing to restore.
 */
function preserveView(tabId: string): () => void {
  const editor = editorsByTab.get(tabId)
  if (editor && !editor.isDestroyed) {
    const { from, to } = editor.state.selection
    const scroller = editor.view.dom.parentElement
    const top = scroller?.scrollTop ?? 0
    return () => {
      if (editor.isDestroyed) return
      const max = editor.state.doc.content.size
      editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) })
      if (scroller) scroller.scrollTop = top
    }
  }
  const view = sourceEditors.get(tabId)?.getEditor()
  if (!view) return () => {}
  const { anchor, head } = view.state.selection.main
  const top = view.scrollDOM.scrollTop
  return () => {
    const live = sourceEditors.get(tabId)?.getEditor()
    if (live !== view) return
    const length = view.state.doc.length
    view.dispatch({ selection: { anchor: Math.min(anchor, length), head: Math.min(head, length) } })
    view.scrollDOM.scrollTop = top
  }
}

// Panel-scoped, like the Wiki's back/forward: the binding only means
// something while focus is in a Prose doc.
function onKeydown(e: KeyboardEvent): void {
  const searchKey = resolve('prose.search')
  if (searchKey && matchesNuxtShortcut(e, searchKey)) {
    e.preventDefault()
    proseStore.searchFocusRequested = true
    return
  }
  const id = proseStore.activeTabId
  if (!id) return
  const key = resolve('prose.toggleSource')
  if (key && matchesNuxtShortcut(e, key)) {
    e.preventDefault()
    proseStore.toggleMode(id)
    return
  }
  // Block moves only mean something with the caret in a WYSIWYG doc.
  const editor = editorsByTab.get(id)
  if (!editor || editor.isDestroyed || !editor.isFocused) return
  for (const direction of ['up', 'down'] as const) {
    const moveKey = resolve(direction === 'up' ? 'prose.moveBlockUp' : 'prose.moveBlockDown')
    if (!moveKey || !matchesNuxtShortcut(e, moveKey)) continue
    e.preventDefault()
    const tr = moveBlock(editor.state, direction)
    if (tr) editor.view.dispatch(tr)
    return
  }
}

// Three columns: navigator rail · editor · contents rail. Either rail can be
// turned off in settings, or collapsed by dragging its divider to the edge.
const showNavigator = computed(() => settingsStore.get('prose.rails.navigator') as boolean)
const showToc = computed(() => settingsStore.get('prose.rails.toc') as boolean)

// Solid `surface.muted`: a translucent tint blends into a colour no theme
// (or Noctalia palette) defines.
const RAIL = 'flex-col min-w-0 overflow-hidden bg-muted'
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
// Header buttons collapse/expand a rail in place, the same as dragging its
// divider to the edge — which works but is a hard target and isn't discoverable.
type RailId = 'navigator' | 'toc'
interface RailPanel {
  isCollapsed: boolean
  collapse: () => void
  expand: () => void
}
const splitterRef = ref<{ panelsRef: RailPanel[] } | null>(null)

function railPanel(id: RailId): RailPanel | undefined {
  const index = splitterItems.value.findIndex((item) => item.id === id)
  return index < 0 ? undefined : splitterRef.value?.panelsRef[index]
}

function railCollapsed(id: RailId): boolean {
  return railPanel(id)?.isCollapsed ?? false
}

function railLabel(id: RailId): string {
  const name = id === 'navigator' ? 'navigator' : 'contents'
  return `${railCollapsed(id) ? 'Show' : 'Hide'} ${name}`
}

function toggleRail(id: RailId): void {
  const panel = railPanel(id)
  if (!panel) return
  if (panel.isCollapsed) panel.expand()
  else panel.collapse()
}

// The palette's "Prose: Toggle Navigator" lands here (see useProseCommands).
watch(
  () => proseStore.navigatorToggleRequests,
  () => toggleRail('navigator')
)

// "Prose: New Doc / New Folder" put an input in the navigator: make sure it shows.
// Sync, because the navigator clears the request as soon as it acts on it.
watch(
  () => proseStore.createRequest,
  (request) => {
    if (request && railCollapsed('navigator')) railPanel('navigator')?.expand()
  },
  { flush: 'sync' }
)

// Search lives in the navigator, so a search request brings the rail back:
// turned on if settings hid it, expanded if it was dragged shut.
watch(
  () => proseStore.searchFocusRequested,
  (requested) => {
    if (!requested) return
    if (!showNavigator.value) {
      settingsStore
        .set('prose.rails.navigator', true)
        .catch((err) => notifyError({ title: "Couldn't show the Prose navigator", error: err }))
    } else if (railCollapsed('navigator')) {
      railPanel('navigator')?.expand()
    }
  },
  { flush: 'sync', immediate: true }
)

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
// Live editor per tab, so the contents rail can read the active one's DOM.
const editorsByTab = new Map<string, Editor>()

// Bumped when the active editor's headings may have changed (registration, an
// edit, a tab switch) so the contents rail rebuilds. `editorsByTab` is plain,
// so this key is also what makes `tocTarget` re-evaluate.
const tocKey = ref(0)
let tocTimer: ReturnType<typeof setTimeout> | undefined

function bumpToc(): void {
  clearTimeout(tocTimer)
  tocTimer = setTimeout(() => tocKey.value++, 150)
}

// The TOC scans the ProseMirror DOM and scroll-spies against EditorContent's
// wrapper, which is the scrolling element (`ui.content: 'overflow-y-auto'`).
const tocTarget = computed(() => {
  void tocKey.value
  const id = proseStore.activeTabId
  const editor = id ? editorsByTab.get(id) : undefined
  if (!editor || editor.isDestroyed) return null
  const container = editor.view.dom as HTMLElement
  return { container, scrollRoot: container.parentElement }
})

// ── Contents rail in source mode ────────────────────────────────────────────
// Headings are parsed from the text; scroll-spy and navigation go through the
// tab's CodeMirror view.

interface SourceEditor {
  getEditor: () => EditorView | null
}
// Plain map, like `editorsByTab`; `sourceEditorsKey` is what reactivity sees.
const sourceEditors = new Map<string, SourceEditor>()
const sourceEditorsKey = ref(0)

function setSourceEditor(tabId: string, el: unknown): void {
  const next = (el as SourceEditor | null) ?? undefined
  if (sourceEditors.get(tabId) === next) return
  if (next) sourceEditors.set(tabId, next)
  else sourceEditors.delete(tabId)
  sourceEditorsKey.value++
  if (next && proseStore.focusTitleTabId === tabId) setTimeout(() => focusTitle(tabId), 0)
  if (next && proseStore.revealMatch?.tabId === tabId) setTimeout(() => revealMatch(tabId), 0)
}

/** Put the caret at the end of a new doc's first line, its `# Title` (WS27-6). */
function focusTitle(tabId: string): void {
  if (proseStore.focusTitleTabId !== tabId) return
  proseStore.focusTitleTabId = null
  const editor = editorsByTab.get(tabId)
  if (editor && !editor.isDestroyed) {
    const first = editor.state.doc.firstChild
    editor.commands.focus(first ? first.nodeSize - 1 : 'end')
    return
  }
  const view = sourceEditors.get(tabId)?.getEditor()
  if (!view) return
  view.dispatch({ selection: { anchor: view.state.doc.line(1).to } })
  view.focus()
}

/** Select and scroll to a search hit's first match in a doc opened from search (WS27-7). */
function revealMatch(tabId: string): void {
  const request = proseStore.revealMatch
  const tab = proseStore.getTab(tabId)
  if (request?.tabId !== tabId || !tab) return
  if (tab.mode === 'source') {
    const view = sourceEditors.get(tabId)?.getEditor()
    if (!view) return // setSourceEditor retries once it mounts
    proseStore.revealMatch = null
    const hit = firstTextMatch(view.state.doc.toString(), request.terms)
    if (hit) {
      view.dispatch({
        selection: { anchor: hit.index, head: hit.index + hit.length },
        effects: EditorView.scrollIntoView(hit.index, { y: 'center' })
      })
    }
    view.focus()
    return
  }
  const editor = editorsByTab.get(tabId)
  if (!editor || editor.isDestroyed) return // registerEditor retries once it mounts
  proseStore.revealMatch = null
  const range = findDocMatch(editor.state.doc, request.terms)
  if (!range) {
    editor.commands.focus('start')
    return
  }
  // Separate commands: inside a chain, focus() restores the pre-chain selection.
  editor.commands.setTextSelection(range)
  editor.commands.focus(null, { scrollIntoView: false })
  // Centre the match rather than leave it on the bottom edge.
  const scroller = editor.view.dom.parentElement
  if (!scroller) return
  const box = scroller.getBoundingClientRect()
  scroller.scrollTop += editor.view.coordsAtPos(range.from).top - box.top - box.height / 2
}

watch(
  () => proseStore.revealMatch,
  (request) => {
    if (request) setTimeout(() => revealMatch(request.tabId), 0)
  },
  { flush: 'post' }
)

function activeSourceView(): EditorView | null {
  void sourceEditorsKey.value
  const tab = proseStore.activeTab
  if (!tab || tab.mode !== 'source') return null
  return sourceEditors.get(tab.id)?.getEditor() ?? null
}

/** 1-based line at the top of the reading band in the active source editor. */
const sourceProbeLine = ref(1)

watch(
  [() => proseStore.activeTabId, () => proseStore.activeTab?.mode, sourceEditorsKey],
  (_value, _old, onCleanup) => {
    const view = activeSourceView()
    if (!view) return
    const scroller = view.scrollDOM
    // The top quarter counts as "current", like the WYSIWYG scroll-spy's band.
    const update = (): void => {
      if (scroller.scrollTop <= 0) {
        sourceProbeLine.value = 1
        return
      }
      const block = view.lineBlockAtHeight(scroller.scrollTop + scroller.clientHeight * 0.25)
      sourceProbeLine.value = view.state.doc.lineAt(block.from).number
    }
    update()
    scroller.addEventListener('scroll', update, { passive: true })
    onCleanup(() => scroller.removeEventListener('scroll', update))
  },
  { immediate: true, flush: 'post' }
)

const sourceToc = computed(() => {
  const tab = proseStore.activeTab
  if (!tab || tab.mode !== 'source') return null
  const headings = markdownHeadings(tab.content)
  let active = -1
  headings.forEach((h, i) => {
    if (h.line <= sourceProbeLine.value) active = i
  })
  return { headings, active }
})

function goToSourceHeading(index: number): void {
  const view = activeSourceView()
  const heading = sourceToc.value?.headings[index]
  if (!view || !heading) return
  const pos = view.state.doc.line(Math.min(heading.line, view.state.doc.lines)).from
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 8 })
  })
  view.focus()
}

/**
 * Register TipTap selection and TOC listeners on the editor instance.
 * Called reactively from the template when `editor` becomes available.
 * Returns undefined so the template expression renders nothing.
 */
function registerEditor(editor: Editor, tabId: string): undefined {
  if (registeredEditors.has(editor)) return undefined
  registeredEditors.add(editor)
  editorsByTab.set(tabId, editor)
  // Deferred: this runs during render, where a reactive write would re-enter it.
  bumpToc()
  if (proseStore.focusTitleTabId === tabId) setTimeout(() => focusTitle(tabId), 0)
  if (proseStore.revealMatch?.tabId === tabId) setTimeout(() => revealMatch(tabId), 0)

  editor.on('update', () => {
    if (proseStore.activeTabId === tabId) bumpToc()
  })
  editor.on('destroy', () => {
    if (editorsByTab.get(tabId) === editor) editorsByTab.delete(tabId)
    if (!proseStore.getTab(tabId)) {
      extensionsByTab.delete(tabId)
      handlersByTab.delete(tabId)
    }
    bumpToc()
  })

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
  clearTimeout(tocTimer)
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
  const groups: ContextMenuItem[][] = [
    [
      {
        label: 'Pin to Chat',
        icon: 'i-tabler-pin',
        onSelect: () => pinSelectionToChat(tab)
      }
    ]
  ]
  const editor = editorsByTab.get(tab.id)
  if (aiEnabled.value && editor && !editor.isDestroyed) {
    groups.push(
      PROSE_AI_ACTIONS.map((action) => ({
        label: PROSE_AI_LABELS[action],
        icon: PROSE_AI_ICONS[action],
        onSelect: () => runAi(tab.id, editor, action)
      }))
    )
  }
  return groups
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

const docTabs = computed<DocTab[]>(() =>
  proseStore.tabs.map((tab) => ({
    id: tab.id,
    title: tab.filename || tab.title,
    dirty: tab.isDirty
  }))
)

function onTabSelect(id: string): void {
  proseStore.setActive(id)
  // Clear selection state when switching tabs
  hasSelection.value = false
  selectedText.value = ''
}

async function onCloseTab(id: string): Promise<void> {
  // Autosave writes pending edits first; only what it couldn't save asks.
  await flushAutosave()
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
