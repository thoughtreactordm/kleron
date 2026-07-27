<template>
  <div
    v-if="isOpen"
    class="absolute top-2 right-4 z-20 flex items-start gap-1 rounded-md border border-default bg-elevated p-1 shadow-lg"
    @keydown.esc.stop.prevent="close"
  >
    <UTooltip :text="showReplace ? 'Hide replace' : 'Show replace'">
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        :icon="showReplace ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        :aria-expanded="showReplace"
        aria-label="Toggle replace"
        @click="toggleReplace"
      />
    </UTooltip>

    <div class="flex flex-col gap-1">
      <!-- Find row -->
      <div class="flex items-center gap-1">
        <UInput
          ref="findInputRef"
          v-model="searchText"
          size="xs"
          placeholder="Find"
          autocomplete="off"
          spellcheck="false"
          :color="queryValid ? 'neutral' : 'error'"
          :highlight="!queryValid"
          :ui="{ root: 'w-64', base: 'pe-[5.5rem] font-mono' }"
          @keydown.enter.prevent="findRelative($event.shiftKey ? -1 : 1)"
        >
          <template #trailing>
            <div class="flex items-center gap-px">
              <UTooltip
                v-for="toggle in TOGGLES"
                :key="toggle.key"
                :text="toggle.label"
              >
                <UButton
                  size="xs"
                  :icon="toggle.icon"
                  :color="toggles[toggle.key] ? 'primary' : 'neutral'"
                  :variant="toggles[toggle.key] ? 'soft' : 'ghost'"
                  :aria-pressed="toggles[toggle.key]"
                  :aria-label="toggle.label"
                  :ui="{ base: 'p-1' }"
                  @click="flip(toggle.key)"
                />
              </UTooltip>
            </div>
          </template>
        </UInput>

        <span class="w-24 shrink-0 truncate text-xs tabular-nums text-muted">
          {{ matchLabel }}
        </span>

        <UTooltip text="Previous match">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-chevron-up"
            aria-label="Previous match"
            :disabled="!hasMatches"
            @click="findRelative(-1)"
          />
        </UTooltip>
        <UTooltip text="Next match">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-chevron-down"
            aria-label="Next match"
            :disabled="!hasMatches"
            @click="findRelative(1)"
          />
        </UTooltip>
        <UTooltip text="Close">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-x"
            aria-label="Close find"
            @click="close"
          />
        </UTooltip>
      </div>

      <!-- Replace row -->
      <div
        v-if="showReplace"
        class="flex items-center gap-1"
      >
        <UInput
          ref="replaceInputRef"
          v-model="replaceText"
          size="xs"
          placeholder="Replace"
          autocomplete="off"
          spellcheck="false"
          color="neutral"
          :ui="{ root: 'w-64', base: 'font-mono' }"
          @keydown.enter.prevent="$event.ctrlKey || $event.metaKey ? runReplaceAll() : runReplace()"
        />

        <UTooltip text="Replace">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-replace"
            aria-label="Replace"
            :disabled="!hasMatches"
            @click="runReplace"
          />
        </UTooltip>
        <UTooltip text="Replace all">
          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-lucide-replace-all"
            aria-label="Replace all"
            :disabled="!hasMatches"
            @click="runReplaceAll"
          />
        </UTooltip>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Find & replace chrome for a CodeMirror view.
 *
 * The query model stays CodeMirror's — this component never searches anything
 * itself, it pushes a `SearchQuery` down through `applySearchQuery` and calls
 * the stock `findNext` / `replaceAll` commands. What it replaces is the panel
 * DOM: `headlessSearch` keeps the search state field alive (which is what match
 * highlighting is gated on) while rendering nothing, so this floats over the
 * editor instead of a bar that reflows the document.
 *
 * The parent owns the view and drives `open` / `close` / `refresh` through the
 * `editorOverlay` facet — nothing here holds a reactive reference to the view,
 * for the same reason `CodeTab` keeps its handle in a plain `let`.
 */

import { computed, nextTick, reactive, ref, watch } from 'vue'
import type { EditorView } from '@codemirror/view'
import {
  applySearchQuery,
  countMatches,
  readSearchQuery,
  searchActions,
  type SearchMatchCount
} from '@renderer/codemirror'

const props = defineProps<{
  /** Resolved lazily: the view outlives no reactive wrapper here on purpose. */
  getView: () => EditorView | null
}>()

type ToggleKey = 'caseSensitive' | 'wholeWord' | 'regexp'

const TOGGLES: { key: ToggleKey; icon: string; label: string }[] = [
  { key: 'caseSensitive', icon: 'i-lucide-case-sensitive', label: 'Match case' },
  { key: 'wholeWord', icon: 'i-lucide-whole-word', label: 'Match whole word' },
  { key: 'regexp', icon: 'i-lucide-regex', label: 'Use regular expression' }
]

const isOpen = ref(false)
const showReplace = ref(false)
const searchText = ref('')
const replaceText = ref('')
const toggles = reactive<Record<ToggleKey, boolean>>({
  caseSensitive: false,
  wholeWord: false,
  regexp: false
})

const queryValid = ref(true)
const matches = ref<SearchMatchCount>({ total: 0, current: 0, capped: false })

const findInputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)
const replaceInputRef = ref<{ inputRef?: HTMLInputElement } | null>(null)

const hasMatches = computed(() => queryValid.value && matches.value.total > 0)

const matchLabel = computed(() => {
  if (!searchText.value) return ''
  if (!queryValid.value) return 'Bad pattern'
  if (matches.value.total === 0) return 'No results'
  const total = matches.value.capped ? `${matches.value.total}+` : String(matches.value.total)
  return matches.value.current > 0 ? `${matches.value.current} of ${total}` : `${total} results`
})

// ── Query plumbing ──────────────────────────────────────────────────────────

function push(): void {
  const view = props.getView()
  if (!view) return
  const spec = applySearchQuery(view, {
    search: searchText.value,
    replace: replaceText.value,
    ...toggles
  })
  queryValid.value = spec.valid || spec.search.length === 0
  refresh()
}

/**
 * Recount against the live document. Called on every query edit and, from the
 * parent's update listener, on every document or selection change — the count
 * and the "N of M" index both move when the user types in the file.
 */
function refresh(): void {
  const view = props.getView()
  matches.value = view ? countMatches(view) : { total: 0, current: 0, capped: false }
}

watch([searchText, replaceText, () => ({ ...toggles })], () => {
  push()
  // Land on a match while typing, the way every editor does — but only when the
  // selection is not already sitting on one, so re-typing inside a word does not
  // yank the viewport away from the match the user is looking at.
  if (matches.value.total > 0 && matches.value.current === 0) findRelative(1)
})

// ── Actions ─────────────────────────────────────────────────────────────────

/**
 * `findNext`/`findPrevious` move the selection and scroll it into view but
 * leave focus where it is, which is what lets Enter repeat from the input. All
 * that is left to do is re-measure.
 */
function findRelative(direction: 1 | -1): void {
  const view = props.getView()
  if (!view) return
  if (direction > 0) searchActions.findNext(view)
  else searchActions.findPrevious(view)
  refresh()
}

function runReplace(): void {
  const view = props.getView()
  if (!view) return
  searchActions.replaceNext(view)
  refresh()
}

function runReplaceAll(): void {
  const view = props.getView()
  if (!view) return
  searchActions.replaceAll(view)
  refresh()
}

function flip(key: ToggleKey): void {
  toggles[key] = !toggles[key]
  focusFind()
}

function toggleReplace(): void {
  showReplace.value = !showReplace.value
  if (showReplace.value) void nextTick(() => replaceInputRef.value?.inputRef?.focus())
  else focusFind()
}

/**
 * `nextTick` for the DOM, then a frame for the focus. When the command comes
 * from the palette, the palette's teardown hands focus back to whatever held it
 * before it opened — landing on the same tick would lose the race.
 */
function focusFind(): void {
  void nextTick(() => {
    requestAnimationFrame(() => {
      const input = findInputRef.value?.inputRef
      input?.focus()
      input?.select()
    })
  })
}

// ── Parent-facing API ───────────────────────────────────────────────────────

function open(options: { replace: boolean }): void {
  const view = props.getView()
  // The command seeds the query from the selection before showing us, so read
  // it back rather than clobbering it with stale component state.
  if (view) {
    const spec = readSearchQuery(view)
    searchText.value = spec.search
    replaceText.value = spec.replace
    toggles.caseSensitive = spec.caseSensitive
    toggles.wholeWord = spec.wholeWord
    toggles.regexp = spec.regexp
    queryValid.value = spec.valid || spec.search.length === 0
  }
  if (options.replace) showReplace.value = true
  isOpen.value = true
  refresh()
  focusFind()
}

function close(): void {
  if (!isOpen.value) return
  isOpen.value = false
  const view = props.getView()
  if (view) searchActions.close(view)
}

defineExpose({ open, close, refresh, isOpen })
</script>
