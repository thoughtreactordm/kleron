<template>
  <div class="flex h-full flex-col overflow-hidden">
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-1">
        <IconButton
          :label="tab.sideBySide ? 'Switch to inline diff' : 'Switch to side-by-side diff'"
          :icon="tab.sideBySide ? 'i-tabler-columns-2' : 'i-tabler-align-left'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="toggleLayout"
        />

        <div class="mx-1 h-4 w-px bg-[var(--ui-border)]" />

        <IconButton
          label="Previous change (Shift+F7)"
          icon="i-tabler-chevron-up"
          size="xs"
          variant="ghost"
          color="neutral"
          :disabled="chunkState.total === 0"
          @click="goToPrev"
        />
        <IconButton
          label="Next change (F7)"
          icon="i-tabler-chevron-down"
          size="xs"
          variant="ghost"
          color="neutral"
          :disabled="chunkState.total === 0"
          @click="goToNext"
        />

        <template v-if="!tab.readOnly">
          <div class="mx-1 h-4 w-px bg-[var(--ui-border)]" />

          <IconButton
            label="Accept this change — keep the modified side"
            icon="i-tabler-check"
            size="xs"
            variant="ghost"
            color="success"
            :disabled="chunkState.total === 0"
            @click="accept"
          />
          <IconButton
            label="Revert this change — restore the original"
            icon="i-tabler-arrow-back-up"
            size="xs"
            variant="ghost"
            color="error"
            :disabled="chunkState.total === 0"
            @click="revert"
          />

          <UDropdownMenu :items="bulkItems">
            <IconButton
              label="Accept or revert all changes"
              icon="i-tabler-dots"
              size="xs"
              variant="ghost"
              color="neutral"
              :disabled="chunkState.total === 0"
            />
          </UDropdownMenu>
        </template>

        <span class="ml-auto flex items-center gap-3 text-xs text-muted select-none">
          <UTooltip
            v-if="tab.modifiedFromBuffer"
            text="This file has unsaved changes in an open editor, so the modified side is that buffer rather than what is on disk."
          >
            <span class="flex items-center gap-1 text-warning">
              <UIcon
                name="i-tabler-file-pencil"
                class="size-3"
              />
              Unsaved buffer
            </span>
          </UTooltip>

          <span>{{ chunkLabel }}</span>

          <UButton
            v-if="canApply"
            size="xs"
            variant="soft"
            color="primary"
            icon="i-tabler-device-floppy"
            :loading="applying"
            @click="applyToFile"
          >
            {{ edited ? 'Apply •' : 'Apply' }}
          </UButton>
          <span v-else-if="tab.readOnly">Read-only diff</span>
        </span>
      </div>
    </PanelHeader>

    <div
      ref="containerRef"
      class="min-h-0 flex-1 overflow-hidden"
    />
  </div>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, h, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
// Explicit import, unlike the rest of the app: auto-import only rewrites identifiers a template
// uses, and UButton is mounted imperatively into a CodeMirror widget, so it needs a real binding.
import UButton from '@nuxt/ui/components/Button.vue'
import type { DiffTab } from '@renderer/types/code'
import PanelHeader from '../panels/_shared/PanelHeader.vue'
import { useCodeStore } from '@renderer/stores/code'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useGitStore } from '@renderer/stores/git'
import { notifyError } from '@renderer/utils/notifyError'
import { useDetachedMounts } from '@renderer/composables/useDetachedMounts'
import {
  createMergeEditor,
  diffActions,
  languageIdFromPath,
  type DiffChunkState,
  type MergeHandle
} from '@renderer/codemirror'

const props = defineProps<{ tab: DiffTab }>()

const codeStore = useCodeStore()
const reviewStore = useReviewStore()
const gitStore = useGitStore()
const toast = useToast()

const containerRef = ref<HTMLElement | null>(null)
const chunkState = ref<DiffChunkState>({ total: 0, current: 0 })
const applying = ref(false)
const edited = ref(false)

// `shallowRef`, not `ref`: the handle owns EditorViews, and deep reactivity over
// an editor's internal graph is the hazard CodeTab documents. Nothing in the
// template reads through it — the chunk counts come from `chunkState`.
const handle = shallowRef<MergeHandle | null>(null)

/**
 * The imperatively-rendered chunk buttons. Their hosts belong to CodeMirror
 * widgets, which are thrown away wholesale on destroy, so each layout rebuild
 * unmounts them all.
 */
const mergeControls = useDetachedMounts()

/**
 * Listens on mousedown: these sit inside contenteditable, and by the time a click completes the
 * caret has moved. The span root dodges the merge theme's button rule, which outranks UButton's
 * classes; `role` keeps it announced, and keyboard users have the toolbar and palette.
 */
function renderMergeControl(
  type: 'accept' | 'reject',
  action: (e: MouseEvent) => void
): HTMLElement {
  const host = document.createElement('span')
  host.addEventListener('mousedown', action)

  const accept = type === 'accept'
  const vnode = h(UButton, {
    as: 'span',
    role: 'button',
    label: accept ? 'Accept' : 'Revert',
    icon: accept ? 'i-tabler-check' : 'i-tabler-arrow-back-up',
    title: accept ? 'Keep the modified side' : 'Restore the original',
    size: 'xs',
    variant: 'subtle',
    color: accept ? 'success' : 'error'
  })
  // Synchronous, so the widget's DOM is complete before CodeMirror inserts it —
  // a later mutation inside a widget is not something the view expects.
  mergeControls.mount(host, vnode)
  return host
}

/**
 * Last value this component pushed to or took from the store. The watcher uses it to tell an agent
 * refresh from the echo of a local edit, without a flag that has to be cleared on every path.
 */
let syncedOriginal = props.tab.original
let syncedModified = props.tab.modified

/**
 * The modified text as last written to or read from the apply target. Edited is measured against
 * it, so applying clears the marker. It is not the same as differing from the original: a chat
 * proposal differs from disk on open.
 */
let baselineContent = props.tab.modified

const applyTarget = computed(() =>
  props.tab.applyPath === undefined ? props.tab.filepath : props.tab.applyPath
)
const canApply = computed(() => !props.tab.readOnly && !!applyTarget.value)

const chunkLabel = computed(() => {
  const { total, current } = chunkState.value
  if (total === 0) return 'No changes'
  const noun = total === 1 ? 'change' : 'changes'
  return current > 0 ? `${current} of ${total} ${noun}` : `${total} ${noun}`
})

const bulkItems = computed<DropdownMenuItem[][]>(() => [
  [
    {
      label: 'Accept all changes',
      icon: 'i-tabler-checks',
      onSelect: () => void acceptAll()
    },
    {
      label: 'Revert all changes',
      icon: 'i-tabler-rotate',
      onSelect: () => void revertAll()
    }
  ]
])

// Each returns a boolean so the same functions back both the toolbar and the diffActions facet
// that the command registry dispatches through.

function accept(): boolean {
  return runChunkAction(() => handle.value?.accept() ?? false)
}

function revert(): boolean {
  return runChunkAction(() => handle.value?.revert() ?? false)
}

function acceptAll(): boolean {
  return runChunkAction(() => handle.value?.acceptAll() ?? false)
}

function revertAll(): boolean {
  return runChunkAction(() => handle.value?.revertAll() ?? false)
}

function runChunkAction(action: () => boolean): boolean {
  if (props.tab.readOnly) return false
  const acted = action()
  if (acted) refreshChunkState()
  return acted
}

function goToNext(): void {
  handle.value?.goToNext()
  handle.value?.focus()
}

function goToPrev(): void {
  handle.value?.goToPrev()
  handle.value?.focus()
}

/**
 * Switching layout rebuilds the view, but review state carries across, not store values: resolved
 * chunks live in the merge view's own original document (accepting advances it), so re-reading
 * tab.original would discard them.
 */
function toggleLayout(): void {
  codeStore.setDiffLayout(props.tab.id, !props.tab.sideBySide)
}

/**
 * Writes the modified side to disk, then stages it in the owning repo so an accepted diff shows as
 * reviewed work in the Git panel. Files outside a repo or ignored ones are written but not staged.
 */
async function applyToFile(): Promise<void> {
  const target = applyTarget.value
  const current = handle.value
  if (!target || !current || applying.value) return

  applying.value = true
  const content = current.getModified()
  try {
    await window.api.fsWriteFile(target, content)
    baselineContent = content
    edited.value = false

    // The same file may also be open as an ordinary editor tab still holding
    // the pre-apply text. Left alone it is clean, stale, and one keystroke from
    // saving the reverted changes straight back over this write.
    const { conflicted } = codeStore.adoptExternalWrite(target, content)

    // Reviewing an outside change ends here: the editor tab comes back holding
    // what was just written. Not staged — keeping or reverting someone else's
    // edit is not a decision to stage it.
    if (props.tab.review) {
      codeStore.closeDiffTab(props.tab.id)
      toast.add({
        title: 'Applied to file',
        description: props.tab.title,
        color: 'success',
        icon: 'i-tabler-check'
      })
      return
    }

    let staged = false
    try {
      staged = await window.api.gitStageOwnedFile(target)
      if (staged) gitStore.refresh()
    } catch (err) {
      notifyError({
        title: 'Applied, but could not stage the file',
        error: err,
        description: `${props.tab.title} was written to disk but not staged. Stage it from the Git panel.`
      })
      return
    }

    if (conflicted.length > 0) {
      toast.add({
        title: 'Applied — but an open editor is out of sync',
        description: `${conflicted[0].title} has unsaved changes, so it was left alone. Saving it will overwrite what you just applied.`,
        color: 'warning',
        icon: 'i-tabler-alert-triangle'
      })
    } else {
      toast.add({
        title: staged ? 'Applied and staged' : 'Applied to file',
        description: props.tab.title,
        color: 'success',
        icon: 'i-tabler-check'
      })
    }
  } catch (err) {
    notifyError({
      title: `Couldn't apply changes to ${props.tab.title}`,
      error: err,
      actions: [{ label: 'Retry', icon: 'i-tabler-rotate', onClick: applyToFile }]
    })
  } finally {
    applying.value = false
  }
}

function refreshChunkState(): void {
  const current = handle.value
  if (!current) return
  chunkState.value = current.chunkState()
  // No-ops when this file is not queued for review, so the diff surface stays
  // usable outside the review flow.
  reviewStore.reportChunkState(props.tab.filepath, chunkState.value.total)
}

function mountMergeEditor(): void {
  const container = containerRef.value
  if (!container) return

  const previous = handle.value
  // Carry the live documents over a layout switch; fall back to the store on a
  // first mount.
  const original = previous?.getOriginal() ?? props.tab.original
  const modified = previous?.getModified() ?? props.tab.modified
  previous?.destroy()
  mergeControls.unmountAll()
  container.replaceChildren()

  const current = createMergeEditor({
    parent: container,
    original,
    modified,
    layout: props.tab.sideBySide ? 'split' : 'unified',
    // `tab.language` is the legacy editor's flavour of id; the path resolves the grammar
    // the same way CodeTab does.
    languageId: languageIdFromPath(props.tab.filepath),
    readOnly: props.tab.readOnly,
    mergeControl: renderMergeControl,
    extensions: diffActions.of({
      goToNext: () => handle.value?.goToNext() ?? false,
      goToPrev: () => handle.value?.goToPrev() ?? false,
      accept,
      revert,
      acceptAll,
      revertAll,
      toggleLayout
    }),
    onModifiedChange: (content) => {
      syncedModified = content
      edited.value = content !== baselineContent
      codeStore.updateDiffModified(props.tab.id, content)
    },
    onChunkState: (state) => {
      chunkState.value = state
      reviewStore.reportChunkState(props.tab.filepath, state.total)
    }
  })

  handle.value = current
  codeStore.registerDiffEditor(props.tab.id, current)

  syncedOriginal = original
  syncedModified = modified

  // The merge extension computes its first diff in a follow-up transaction, so
  // the count is not available on this frame.
  requestAnimationFrame(() => {
    if (handle.value === current) refreshChunkState()
  })
}

onMounted(mountMergeEditor)

watch(
  () => props.tab.sideBySide,
  () => mountMergeEditor()
)

// Content pushed from outside, such as an agent refresh or a git re-read. Local edits also arrive
// here via updateDiffModified, but the sync marker filters them out so the view is not reset on
// every keystroke.
watch(
  () => [props.tab.original, props.tab.modified] as const,
  ([original, modified]) => {
    const current = handle.value
    if (!current) return
    if (original !== syncedOriginal) {
      syncedOriginal = original
      current.setOriginal(original)
    }
    if (modified !== syncedModified) {
      syncedModified = modified
      baselineContent = modified
      edited.value = false
      current.setModified(modified)
    }
    refreshChunkState()
  }
)

watch(
  () => props.tab.filepath,
  (filepath) => void handle.value?.setLanguage(languageIdFromPath(filepath))
)

onUnmounted(() => {
  codeStore.unregisterDiffEditor(props.tab.id)
  handle.value?.destroy()
  handle.value = null
  mergeControls.unmountAll()
})
</script>
