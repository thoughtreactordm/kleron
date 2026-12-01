<template>
  <UDropdownMenu
    v-if="snapshot"
    :key="snapshot.id"
    v-model:open="open"
    :items="items"
    :modal="false"
    :content="{ side: 'bottom', align: 'start', sideOffset: 0, onCloseAutoFocus }"
  >
    <!-- Zero-size anchor at the cursor: the menu positions against it. -->
    <div
      class="fixed size-0 pointer-events-none"
      :style="{ left: `${snapshot.x}px`, top: `${snapshot.y}px` }"
    />
  </UDropdownMenu>
</template>

<script setup lang="ts">
/**
 * Global right-click menu (WS12-1). Electron draws no native context menu, so
 * main forwards Chromium's `context-menu` params (spelling suggestions, edit
 * flags) and this draws them in Nuxt UI; actions run back in main as Chromium
 * edit commands, so undo, paste handlers and editors behave like the keyboard.
 *
 * Chromium only raises the event when no DOM handler cancelled the right-click,
 * so component-level UContextMenus keep priority on their own. Surfaces that
 * own right-click semantics (CodeMirror, xterm) are excluded here.
 */
import { ref, computed, onMounted, onUnmounted } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { Editor } from '@tiptap/core'
import type { EditContextMenuParams } from '@shared/contextMenu'
import { captureEditTarget, restoreEditTarget, type EditTarget } from '@renderer/utils/editTarget'
import { notifyError } from '@renderer/utils/notifyError'

const EXCLUDED = '.cm-editor, .xterm'
const MAX_SUGGESTIONS = 5

/** DOM state captured at right-click, before the menu takes focus. */
interface Pending extends EditTarget {
  x: number
  y: number
  excluded: boolean
  /** Panel (or body) that a non-editable Select All covers. */
  scope: HTMLElement
}

interface Snapshot extends Pending {
  id: number
  params: EditContextMenuParams
}

const snapshot = ref<Snapshot | null>(null)
const open = ref(false)
let pending: Pending | null = null
let nextId = 0
let acted = false

function onDomContextMenu(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null
  pending = {
    ...captureEditTarget(),
    x: event.clientX,
    y: event.clientY,
    excluded: !target || !!target.closest(EXCLUDED),
    scope: target?.closest<HTMLElement>('.dv-content-container') ?? document.body
  }
}

function onShow(params: EditContextMenuParams): void {
  const captured = pending
  pending = null
  if (!captured || captured.excluded) return
  acted = false
  snapshot.value = { ...captured, id: ++nextId, params }
  open.value = true
}

function run(snap: Snapshot, action: () => Promise<void>): void {
  acted = true
  restoreEditTarget(snap)
  action().catch((error: unknown) => {
    notifyError({ title: "Couldn't run that edit action", error })
  })
}

function onCloseAutoFocus(event: Event): void {
  // Reka would focus the zero-size anchor; send focus back to the field
  // instead when the menu was dismissed without an action.
  event.preventDefault()
  const snap = snapshot.value
  if (snap && !acted && !open.value) restoreEditTarget(snap)
}

function selectAll(snap: Snapshot): void {
  if (snap.params.isEditable) {
    run(snap, () => window.api.contextMenuEdit('selectAll'))
    return
  }
  // Chromium's selectAll grabs the whole window; scope it to the panel.
  acted = true
  const range = document.createRange()
  range.selectNodeContents(snap.scope)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/**
 * ProseMirror (TipTap) owns its document: Chromium's replaceMisspelling edits
 * the DOM behind its back and the correction never reaches the editor state.
 * Replace the word with a transaction instead. False when the target isn't a
 * ProseMirror editor or the word can't be located, so Chromium handles it.
 */
function replaceInProseMirror(snap: Snapshot, word: string, suggestion: string): boolean {
  const root = snap.focused?.closest<HTMLElement & { editor?: Editor }>('.ProseMirror')
  const view = root?.editor?.isDestroyed === false ? root.editor.view : null
  if (!view || !snap.range) return false
  let pos: number
  try {
    pos = view.posAtDOM(snap.range.startContainer, snap.range.startOffset)
  } catch {
    return false
  }
  const $pos = view.state.doc.resolve(pos)
  const start = $pos.start()
  // One placeholder char per inline leaf keeps string offsets == doc offsets.
  const text = $pos.parent.textBetween(0, $pos.parent.content.size, undefined, '￼')
  // The occurrence of the word nearest the right-click position.
  const caret = pos - start
  const gap = (i: number): number => Math.max(0, i - caret, caret - (i + word.length))
  let best = -1
  for (let i = text.indexOf(word); i !== -1; i = text.indexOf(word, i + 1)) {
    if (best === -1 || gap(i) < gap(best)) best = i
  }
  if (best === -1) return false
  view.dispatch(view.state.tr.insertText(suggestion, start + best, start + best + word.length))
  view.focus()
  return true
}

function spellingItems(snap: Snapshot): DropdownMenuItem[] {
  const word = snap.params.misspelledWord
  const suggestions: DropdownMenuItem[] = snap.params.dictionarySuggestions
    .slice(0, MAX_SUGGESTIONS)
    .map((suggestion) => ({
      label: suggestion,
      onSelect: () =>
        run(snap, async () => {
          if (!replaceInProseMirror(snap, word, suggestion)) {
            await window.api.contextMenuReplaceMisspelling(suggestion)
          }
        })
    }))
  return [
    ...(suggestions.length ? suggestions : [{ label: 'No suggestions', disabled: true }]),
    {
      label: 'Add to Dictionary',
      icon: 'i-lucide-book-plus',
      onSelect: () => run(snap, () => window.api.contextMenuAddToDictionary(word))
    }
  ]
}

const items = computed<DropdownMenuItem[][]>(() => {
  const snap = snapshot.value
  if (!snap) return []
  const { params } = snap
  const groups: DropdownMenuItem[][] = []
  if (params.misspelledWord) groups.push(spellingItems(snap))
  groups.push(
    [
      {
        label: 'Cut',
        icon: 'i-lucide-scissors',
        kbds: ['meta', 'x'],
        disabled: !params.canCut,
        onSelect: () => run(snap, () => window.api.contextMenuEdit('cut'))
      },
      {
        label: 'Copy',
        icon: 'i-lucide-copy',
        kbds: ['meta', 'c'],
        disabled: !params.canCopy,
        onSelect: () => run(snap, () => window.api.contextMenuEdit('copy'))
      },
      {
        label: 'Paste',
        icon: 'i-lucide-clipboard-paste',
        kbds: ['meta', 'v'],
        disabled: !params.canPaste,
        onSelect: () => run(snap, () => window.api.contextMenuEdit('paste'))
      }
    ],
    [
      {
        label: 'Select All',
        icon: 'i-lucide-text-select',
        kbds: ['meta', 'a'],
        onSelect: () => selectAll(snap)
      }
    ]
  )
  return groups
})

onMounted(() => {
  // Capture phase: record the DOM state before any handler moves focus.
  window.addEventListener('contextmenu', onDomContextMenu, true)
})

useIpcListener(window.api.onContextMenu, onShow)

onUnmounted(() => {
  window.removeEventListener('contextmenu', onDomContextMenu, true)
})
</script>
