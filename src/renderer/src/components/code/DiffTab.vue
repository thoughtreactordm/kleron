<template>
  <div class="flex h-full flex-col overflow-hidden">
    <PanelHeader>
      <div class="flex min-w-0 flex-1 items-center gap-1">
        <UTooltip :text="tab.sideBySide ? 'Switch to inline diff' : 'Switch to side-by-side diff'">
          <UButton
            :icon="tab.sideBySide ? 'i-lucide-columns-2' : 'i-lucide-align-left'"
            size="xs"
            variant="ghost"
            color="neutral"
            @click="toggleLayout"
          />
        </UTooltip>

        <div class="mx-1 h-4 w-px bg-[var(--ui-border)]" />

        <UTooltip text="Previous change (Shift+F7)">
          <UButton
            icon="i-lucide-chevron-up"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="chunkState.total === 0"
            @click="goToPrev"
          />
        </UTooltip>
        <UTooltip text="Next change (F7)">
          <UButton
            icon="i-lucide-chevron-down"
            size="xs"
            variant="ghost"
            color="neutral"
            :disabled="chunkState.total === 0"
            @click="goToNext"
          />
        </UTooltip>

        <template v-if="!tab.readOnly">
          <div class="mx-1 h-4 w-px bg-[var(--ui-border)]" />

          <UTooltip text="Accept this change — keep the modified side">
            <UButton
              icon="i-lucide-check"
              size="xs"
              variant="ghost"
              color="success"
              :disabled="chunkState.total === 0"
              @click="accept"
            />
          </UTooltip>
          <UTooltip text="Revert this change — restore the original">
            <UButton
              icon="i-lucide-undo-2"
              size="xs"
              variant="ghost"
              color="error"
              :disabled="chunkState.total === 0"
              @click="revert"
            />
          </UTooltip>

          <UDropdownMenu :items="bulkItems">
            <UButton
              icon="i-lucide-ellipsis"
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
                name="i-lucide-file-pen"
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
            icon="i-lucide-save"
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
import {
  computed,
  getCurrentInstance,
  h,
  onMounted,
  onUnmounted,
  ref,
  render,
  shallowRef,
  watch
} from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
// Explicit, unlike everywhere else in the app: Nuxt UI components arrive by
// compile-time auto-import, which only rewrites identifiers a *template* uses.
// This one is mounted imperatively into a CodeMirror widget, so it has to be a
// real binding.
import UButton from '@nuxt/ui/components/Button.vue'
import type { DiffTab } from '@renderer/types/code'
import PanelHeader from '../panels/_shared/PanelHeader.vue'
import { useCodeStore } from '@renderer/stores/code'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { useGitStore } from '@renderer/stores/git'
import { notifyError } from '@renderer/utils/notifyError'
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

// ── Per-chunk controls ──────────────────────────────────────────────────────

/**
 * The app context the imperatively-rendered chunk buttons run in.
 *
 * A vnode rendered outside a component tree has no access to provides, the
 * Nuxt UI app config or the icon collections, and a `UButton` without them
 * renders unstyled. Grabbing the context here and stamping it on each vnode is
 * what makes them ordinary app buttons rather than orphans.
 */
const appContext = getCurrentInstance()?.appContext ?? null

/** Hosts with a live Vue subtree, so they can be unmounted rather than dropped. */
const mountedControls = new Set<HTMLElement>()

/**
 * Render one of the merge view's per-chunk controls.
 *
 * The listener goes on the host rather than the button because it does not
 * depend on `UButton` forwarding an `onMousedown` attr, and `mousedown` rather
 * than `click` because these sit inside the editor's contenteditable — by the
 * time a click completes the press has already moved the caret. `action`
 * already calls `preventDefault`.
 *
 * "Revert" rather than the package's "Reject" so one verb is used everywhere:
 * the toolbar, the palette commands and these all say the same thing.
 *
 * `as: 'span'` is what lets it look like an actual `UButton`. The merge
 * package's base theme carries `.cm-deletedChunk button { color: white;
 * border-radius: 3px; border: none }`, and at (0,1,1) that outranks every
 * Tailwind utility class the component puts on itself — Tailwind emits no
 * `@layer` here, so specificity decides and the button loses. Rendering the
 * root as a span means the selector never matches and the variant governs its
 * own appearance, rather than the theme re-declaring colours it does not own.
 * The press is handled on the host, so nothing depended on the native element;
 * `role` keeps it announced correctly, and the keyboard route to these actions
 * is the toolbar and the palette commands, which are real buttons.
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
    icon: accept ? 'i-lucide-check' : 'i-lucide-undo-2',
    title: accept ? 'Keep the modified side' : 'Restore the original',
    size: 'xs',
    variant: 'subtle',
    color: accept ? 'success' : 'error'
  })
  if (appContext) vnode.appContext = appContext

  // Synchronous, so the widget's DOM is complete before CodeMirror inserts it —
  // a later mutation inside a widget is not something the view expects.
  render(vnode, host)
  mountedControls.add(host)
  return host
}

/**
 * Unmount every chunk button. Their hosts belong to CodeMirror widgets, which
 * are thrown away wholesale on destroy, so without this the component instances
 * inside them are never torn down.
 */
function unmountMergeControls(): void {
  for (const host of mountedControls) render(null, host)
  mountedControls.clear()
}

/**
 * Last value this component pushed to (or took from) the store.
 *
 * The store and the merge view both hold the modified text, so the watcher below
 * needs to tell "an agent refreshed this diff" from "the echo of an edit we just
 * made". Comparing against what we last exchanged does that without a flag that
 * has to be cleared on every path.
 */
let syncedOriginal = props.tab.original
let syncedModified = props.tab.modified

/**
 * The modified text as last written to (or read from) the apply target.
 *
 * `edited` is measured against this rather than a one-way flag, so applying
 * clears the marker and a subsequent undo back to the applied text clears it
 * again. It is *not* the same as "differs from the original" — a chat proposal
 * differs from disk the moment it opens, and that is not the user's edit.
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
      icon: 'i-lucide-check-check',
      onSelect: () => void acceptAll()
    },
    {
      label: 'Revert all changes',
      icon: 'i-lucide-rotate-ccw',
      onSelect: () => void revertAll()
    }
  ]
])

// ── Chunk verbs ─────────────────────────────────────────────────────────────
//
// Each returns a boolean so the same functions can back both the toolbar and
// the `diffActions` facet the command registry dispatches through.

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

// ── Layout ──────────────────────────────────────────────────────────────────

/**
 * Unified and side-by-side are structurally different renderers, so switching
 * rebuilds the view. What carries across is the *review state*, not the store
 * values: chunks resolved so far live in the merge view's own original document
 * (accepting advances it), and would be thrown away by re-reading `tab.original`.
 */
function toggleLayout(): void {
  codeStore.setDiffLayout(props.tab.id, !props.tab.sideBySide)
}

// ── Apply ───────────────────────────────────────────────────────────────────

/**
 * Write the modified side to disk, then stage it in the repo that owns it.
 *
 * This is the whole "act on it" payoff: a diff that started as an agent
 * proposal, was edited and had chunks reverted, lands on disk as whatever the
 * reviewer left in the buffer. Staging (WS24-11) makes an accepted diff show up
 * as reviewed work in the Git panel. Files outside any repo, or ignored ones, are
 * written but not staged.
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
        icon: 'i-lucide-check'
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
        icon: 'i-lucide-triangle-alert'
      })
    } else {
      toast.add({
        title: staged ? 'Applied and staged' : 'Applied to file',
        description: props.tab.title,
        color: 'success',
        icon: 'i-lucide-check'
      })
    }
  } catch (err) {
    console.error('[DiffTab:apply] write failed:', target, err)
    toast.add({
      title: 'Could not apply changes',
      description: String(err),
      color: 'error',
      icon: 'i-lucide-triangle-alert'
    })
  } finally {
    applying.value = false
  }
}

// ── Review integration ──────────────────────────────────────────────────────

function refreshChunkState(): void {
  const current = handle.value
  if (!current) return
  chunkState.value = current.chunkState()
  // No-ops when this file is not queued for review, so the diff surface stays
  // usable outside the review flow.
  reviewStore.reportChunkState(props.tab.filepath, chunkState.value.total)
}

// ── Lifecycle ───────────────────────────────────────────────────────────────

function mountMergeEditor(): void {
  const container = containerRef.value
  if (!container) return

  const previous = handle.value
  // Carry the live documents over a layout switch; fall back to the store on a
  // first mount.
  const original = previous?.getOriginal() ?? props.tab.original
  const modified = previous?.getModified() ?? props.tab.modified
  previous?.destroy()
  unmountMergeControls()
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

// Content pushed in from outside — an agent refreshing the diff, or a git
// refresh re-reading the working tree. Locally-made edits arrive here too (via
// `updateDiffModified`) and are filtered out by the sync marker, which is what
// stops the view from being reset on every keystroke.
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
  unmountMergeControls()
})
</script>
