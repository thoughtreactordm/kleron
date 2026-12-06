<template>
  <!-- The title is rendered visually hidden (the #content slot replaces the
       header) and names the dialog for assistive tech. -->
  <UModal
    :open="modelValue"
    title="Command palette"
    :content="{ onCloseAutoFocus }"
    @update:open="$emit('update:modelValue', $event)"
  >
    <template #content>
      <div
        ref="paletteWrapper"
        class="relative"
        @keydown="onKeydown"
      >
        <div
          v-if="
            isCommandMode ||
            isTerminalMode ||
            isChatMode ||
            isGitMode ||
            isWikiMode ||
            isKanbanMode ||
            isArtifactMode ||
            isInspectorMode
          "
          ref="badgeContainer"
          class="absolute left-9 top-0 z-10 pointer-events-none h-12 flex items-center gap-1"
        >
          <UBadge
            v-if="isGitMode"
            color="neutral"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                name="i-lucide-git-branch"
                class="size-3"
              />
            </template>
            Git
          </UBadge>
          <UBadge
            v-if="gitOpMeta"
            :color="gitOp === 'discard-all' ? 'error' : 'primary'"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                :name="gitOpMeta.icon"
                class="size-3"
              />
            </template>
            {{ gitOpMeta.label }}
          </UBadge>
          <UBadge
            v-if="isCommandMode && !isGitMode"
            color="primary"
            variant="subtle"
            size="md"
          >
            &gt;
          </UBadge>
          <UBadge
            v-if="isTerminalMode"
            color="warning"
            variant="subtle"
            size="md"
          >
            !
          </UBadge>
          <UBadge
            v-if="isChatMode"
            color="info"
            variant="subtle"
            size="md"
          >
            @
          </UBadge>
          <UBadge
            v-if="isChatMode && chatSelectedAgent"
            :color="BRAND_BADGE_COLORS[chatSelectedAgent.brand ?? ''] ?? 'neutral'"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                :name="chatSelectedAgent.icon ?? 'i-lucide-bot'"
                class="size-3"
              />
            </template>
            {{ chatSelectedAgent.label }}
          </UBadge>
          <UBadge
            v-if="isWikiMode"
            color="success"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                name="i-lucide-book-open-text"
                class="size-3"
              />
            </template>
            Wiki
          </UBadge>
          <UBadge
            v-if="isKanbanMode"
            color="warning"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                name="i-lucide-square-kanban"
                class="size-3"
              />
            </template>
            Kanban
          </UBadge>
          <UBadge
            v-if="isArtifactMode"
            color="secondary"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                name="i-lucide-shapes"
                class="size-3"
              />
            </template>
            Artifacts
          </UBadge>
          <UBadge
            v-if="isInspectorMode"
            color="info"
            variant="subtle"
            size="md"
          >
            <template #leading>
              <UIcon
                name="i-lucide-table-properties"
                class="size-3"
              />
            </template>
            Inspect
          </UBadge>
        </div>
        <UCommandPalette
          v-model:search-term="searchTerm"
          :groups="groups"
          :placeholder="placeholder"
          :loading="isLoadingFiles || asyncLoading"
          :ui="paletteUi"
          @update:model-value="onSelect"
        >
          <template #empty>
            <div class="flex flex-col items-center justify-center py-6 gap-2 text-muted">
              <UIcon
                :name="
                  isGitMode
                    ? 'i-lucide-git-branch'
                    : isWikiMode
                      ? 'i-lucide-book-open-text'
                      : isKanbanMode
                        ? 'i-lucide-square-kanban'
                        : isArtifactMode
                          ? 'i-lucide-shapes'
                          : isInspectorMode
                            ? 'i-lucide-table-properties'
                            : isChatMode
                              ? 'i-lucide-message-square'
                              : isTerminalMode
                                ? 'i-lucide-terminal'
                                : 'i-lucide-search'
                "
                class="size-6"
              />
              <span class="text-sm">{{ emptyLabel }}</span>
              <span
                v-if="isTerminalMode && searchTerm.trim()"
                class="text-xs text-dimmed"
                >Press Enter to run</span
              >
              <span
                v-if="isChatMode && chatPhase === 'prompt' && searchTerm.trim()"
                class="text-xs text-dimmed"
                >Press Enter to send</span
              >
              <span
                v-if="isGitMode && gitPhase === 'text' && searchTerm.trim()"
                class="text-xs text-dimmed"
                >Press Enter to {{ gitOp === 'commit' ? 'commit' : 'create' }}</span
              >
            </div>
          </template>

          <template #footer>
            <div class="flex w-full flex-wrap items-center justify-center gap-x-1 gap-y-0.5">
              <UButton
                v-for="scope in scopeHints"
                :key="scope.mode"
                :color="scope.active ? 'primary' : 'neutral'"
                :variant="scope.active ? 'soft' : 'ghost'"
                size="xs"
                class="gap-1"
                @click="enterScope(scope.mode)"
              >
                <UKbd
                  v-if="scope.prefix"
                  :value="scope.prefix"
                  size="sm"
                />
                <span>{{ scope.label }}</span>
                <span
                  v-if="scope.kbds.length"
                  class="flex items-center gap-0.5 text-dimmed"
                >
                  <UKbd
                    v-for="key in scope.kbds"
                    :key="key"
                    :value="key"
                    variant="subtle"
                    size="sm"
                  />
                </span>
              </UButton>
              <span
                v-if="currentMode !== 'file'"
                class="flex items-center gap-1 px-1 type-micro text-dimmed"
              >
                <UKbd
                  value="backspace"
                  size="sm"
                />
                <span>exit scope</span>
              </span>
            </div>
          </template>
        </UCommandPalette>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, watch, watchEffect, nextTick, useTemplateRef } from 'vue'
import { bindingToKbds, useShortcuts } from '../composables/useShortcuts'
import type { ShortcutAction } from '@shared/shortcuts'
import { useAppStore } from '../stores/app'
import { useCommandPaletteStore } from '../stores/commandPalette'
import { isPopoutWindow, popoutHostPanelId } from '@renderer/utils/popout'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import type { PopoutDispatch } from '@shared/popout'
import type {
  AsyncPaletteMode,
  PaletteContext,
  PaletteGroup,
  PaletteMode
} from './commandPalette/types'
import { useFileMode } from './commandPalette/fileMode'
import { useCommandMode } from './commandPalette/commandMode'
import { useGitMode } from './commandPalette/gitMode'
import { useTerminalMode } from './commandPalette/terminalMode'
import { BRAND_BADGE_COLORS, useChatMode } from './commandPalette/chatMode'
import { useWikiMode } from './commandPalette/wikiMode'
import { useKanbanMode } from './commandPalette/kanbanMode'
import { useArtifactMode } from './commandPalette/artifactMode'
import { useInspectorMode } from './commandPalette/inspectorMode'

// The palette shell: mode state, prefixes, keyboard and focus handoff. What each
// scope lists and does on select lives in its provider in ./commandPalette/.

const props = defineProps<{
  modelValue: boolean
  mode: PaletteMode
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { resolve: resolveShortcut } = useShortcuts()
const store = useAppStore()
const paletteStore = useCommandPaletteStore()

const searchTerm = ref('')

// ── Focus handoff ──────────────────────────────────────────────────────────

/**
 * Set by actions that deliberately move the caret somewhere on the way out, so
 * `onCloseAutoFocus` knows to leave it there.
 */
let focusHandedOff = false

watch(
  () => props.modelValue,
  (open) => {
    if (open) focusHandedOff = false
  }
)

/**
 * With no `DialogTrigger` to restore to, reka captures whatever held focus when
 * the palette opened and calls it the trigger (`DialogContentImpl`'s `onMounted`),
 * then focuses it when the leave transition ends — a good ~180ms after an action
 * has already put the caret where the user wants it. Preventing the default
 * stops both that restore and `FocusScope`'s own fallback to
 * `previouslyFocusedElement`.
 *
 * Only when an action claimed focus: dismissing the palette without picking
 * anything should still hand focus back to where it came from.
 */
function onCloseAutoFocus(event: Event): void {
  if (focusHandedOff) event.preventDefault()
}

// ── Dynamic badge-width → input padding ───────────────────────────────────

const badgeContainerRef = useTemplateRef<HTMLDivElement>('badgeContainer')
const paletteWrapperRef = useTemplateRef<HTMLDivElement>('paletteWrapper')
const badgePadPx = ref(0)

function measureBadgePad(): void {
  const badge = badgeContainerRef.value
  if (badge) {
    badgePadPx.value = badge.offsetLeft + badge.offsetWidth + 8
  } else {
    badgePadPx.value = 0
  }
}

let badgeRo: ResizeObserver | null = null

watch(badgeContainerRef, (el, _old, onCleanup) => {
  badgeRo?.disconnect()
  badgeRo = null
  measureBadgePad()
  if (!el) return
  badgeRo = new ResizeObserver(() => measureBadgePad())
  badgeRo.observe(el)
  onCleanup(() => {
    badgeRo?.disconnect()
    badgeRo = null
  })
})

watchEffect(
  () => {
    const wrapper = paletteWrapperRef.value
    if (!wrapper) return
    const input = wrapper.querySelector('input')
    if (!input) return
    if (badgePadPx.value > 0) {
      input.style.paddingLeft = `${badgePadPx.value}px`
    } else {
      input.style.removeProperty('padding-left')
    }
  },
  { flush: 'post' }
)

// ── Mode providers ─────────────────────────────────────────────────────────

/** Hand a palette pick from a pop-out to the main window, reporting a failed hand-off. */
function dispatchToMainWindow(payload: PopoutDispatch): void {
  window.api.popoutDispatch(payload).catch((error: unknown) => {
    notifyError({
      title: "Couldn't send that to the main window",
      error,
      description: `${errorMessage(error)}. Run it from the main window instead.`
    })
  })
}

const ctx: PaletteContext = {
  projectPath: () => store.currentProject?.path,
  searchTerm,
  close: ({ handOffFocus = false } = {}) => {
    if (handOffFocus) focusHandedOff = true
    emit('update:modelValue', false)
  },
  remeasure: () => void nextTick(measureBadgePad),
  isPopout: isPopoutWindow(),
  popoutHost: popoutHostPanelId(),
  dispatchToMain: dispatchToMainWindow
}

const isCommandMode = ref(false)
const isTerminalMode = ref(false)
const isChatMode = ref(false)
// PM search modes (wiki / kanban / artifact). Prefix-entered like the others
// (? wiki, # kanban, ~ artifact). Unlike the others their result sets are
// resolved asynchronously (a wiki full-text search hits the main process), so
// they render from `asyncGroups` — see the debounced watcher.
const isWikiMode = ref(false)
const isKanbanMode = ref(false)
const isArtifactMode = ref(false)
// "Inspect Type…" (WS3-16): opened by its command only, so it has no prefix.
const isInspectorMode = ref(false)

const files = useFileMode(ctx)
const git = useGitMode(ctx)
const commandMode = useCommandMode(ctx, git)
const terminal = useTerminalMode(ctx)
const chat = useChatMode(ctx, isChatMode)
const asyncModes: Record<'wiki' | 'kanban' | 'artifact' | 'inspector', AsyncPaletteMode> = {
  wiki: useWikiMode(ctx),
  kanban: useKanbanMode(ctx),
  artifact: useArtifactMode(ctx),
  inspector: useInspectorMode(ctx)
}

// Template-facing aliases.
const isLoadingFiles = files.isLoading
const isGitMode = git.active
const gitPhase = git.phase
const gitOp = git.op
const gitOpMeta = git.opMeta
const chatPhase = chat.phase
const chatSelectedAgent = chat.selectedAgent

// Shallow: results are replaced wholesale, and deep-unwrapping the item type is too deep for TS.
const asyncGroups = shallowRef<PaletteGroup[]>([])
const asyncLoading = ref(false)
// Bumped on every async search kick-off; a resolved batch commits only when it
// still matches the latest version, so a slow query can never overwrite newer
// results (mirrors WikiSearchPopover's token guard).
let asyncSearchVersion = 0
let asyncDebounceTimer: ReturnType<typeof setTimeout> | null = null

/** Reset every mode flag — used before entering a PM mode or on (re)open. */
function clearAllModes(): void {
  isCommandMode.value = false
  isTerminalMode.value = false
  isChatMode.value = false
  isWikiMode.value = false
  isKanbanMode.value = false
  isArtifactMode.value = false
  isInspectorMode.value = false
}

/** Start fresh in `mode`: on open, and when the requested mode changes. */
function resetTo(mode: PaletteMode): void {
  clearAllModes()
  isCommandMode.value = mode === 'command'
  isTerminalMode.value = mode === 'terminal'
  isChatMode.value = mode === 'chat'
  isWikiMode.value = mode === 'wiki'
  isKanbanMode.value = mode === 'kanban'
  isArtifactMode.value = mode === 'artifact'
  isInspectorMode.value = mode === 'inspector'
  if (mode === 'chat') chat.reset()
  git.clear()
  searchTerm.value = ''
  asyncGroups.value = []
  asyncLoading.value = false
}

// ── Mode resolution ────────────────────────────────────────────────────────

const currentMode = computed<PaletteMode | 'git'>(() => {
  if (isGitMode.value) return 'git'
  if (isWikiMode.value) return 'wiki'
  if (isKanbanMode.value) return 'kanban'
  if (isArtifactMode.value) return 'artifact'
  if (isInspectorMode.value) return 'inspector'
  if (isChatMode.value) return 'chat'
  if (isTerminalMode.value) return 'terminal'
  return isCommandMode.value ? 'command' : 'file'
})

const placeholder = computed(() => {
  if (currentMode.value === 'git') return git.placeholder()
  if (currentMode.value === 'chat') {
    return chatPhase.value === 'agent' ? 'Select model…' : 'Enter prompt…'
  }
  if (currentMode.value === 'wiki') return 'Search wiki docs…'
  if (currentMode.value === 'kanban') {
    return paletteStore.cardPick?.placeholder ?? 'Search kanban cards…'
  }
  if (currentMode.value === 'artifact') return 'Search artifacts…'
  if (currentMode.value === 'inspector') return 'Inspect a type…'
  if (currentMode.value === 'terminal') return 'Run in terminal…'
  return currentMode.value === 'command' ? 'Search commands…' : 'Search files…'
})

const emptyLabel = computed(() => {
  if (currentMode.value === 'git') return git.emptyLabel()
  if (currentMode.value === 'chat') {
    return chatPhase.value === 'agent' ? 'Type to filter models' : 'Type a prompt for the agent'
  }
  if (currentMode.value === 'wiki') return 'No wiki docs found'
  if (currentMode.value === 'kanban') return 'No kanban cards found'
  if (currentMode.value === 'artifact') return 'No artifacts found'
  if (currentMode.value === 'inspector') return 'No types — declare them in .kleron/model.json'
  if (currentMode.value === 'terminal') return 'Type a command to run'
  return currentMode.value === 'command' ? 'No commands match' : 'No files found'
})

const paletteUi = { viewport: 'max-h-[min(400px,50vh)]', footer: 'px-1.5 py-1' }

const groups = computed((): PaletteGroup[] => {
  const query = searchTerm.value
  switch (currentMode.value) {
    case 'wiki':
    case 'kanban':
    case 'artifact':
    case 'inspector':
      return asyncGroups.value
    case 'git':
      return git.groups(query)
    case 'terminal':
      return terminal.groups(query)
    case 'chat':
      return chat.groups(query)
    case 'command':
      return commandMode.groups(query)
    default:
      return files.groups(query)
  }
})

// ── Scope hints footer ─────────────────────────────────────────────────────
// Lists every search scope with its prefix and the shortcut that opens the
// palette straight into it. Clicking one switches scope in place.

const SCOPES: { mode: PaletteMode; prefix: string; label: string; action?: ShortcutAction }[] = [
  { mode: 'file', prefix: '', label: 'Files', action: 'commandPalette.fileSearch' },
  { mode: 'command', prefix: '>', label: 'Commands', action: 'commandPalette.toggle' },
  { mode: 'terminal', prefix: '!', label: 'Terminal', action: 'commandPalette.terminalRun' },
  { mode: 'chat', prefix: '@', label: 'Chat', action: 'commandPalette.chatRun' },
  { mode: 'wiki', prefix: '?', label: 'Wiki' },
  { mode: 'kanban', prefix: '#', label: 'Kanban' },
  { mode: 'artifact', prefix: '~', label: 'Artifacts' }
]

const scopeHints = computed(() =>
  SCOPES.map((s) => ({
    ...s,
    // The git sub-phase is reached from command mode, so it lights Commands.
    active: currentMode.value === s.mode || (s.mode === 'command' && isGitMode.value),
    kbds: s.action ? bindingToKbds(resolveShortcut(s.action)) : []
  }))
)

async function enterScope(mode: PaletteMode): Promise<void> {
  git.clear()
  clearAllModes()
  const prefix = SCOPES.find((s) => s.mode === mode)?.prefix ?? ''
  // Routing through the prefix reuses the searchTerm watcher's mode entry
  // (chat phase reset, model loading) instead of duplicating it here.
  // Cleared first so the watcher still fires when a PM-mode query already
  // equals the prefix (e.g. searching the wiki for a literal "?").
  searchTerm.value = ''
  await nextTick()
  searchTerm.value = prefix
  await nextTick()
  measureBadgePad()
  paletteWrapperRef.value?.querySelector('input')?.focus()
}

// ── Mode switching ─────────────────────────────────────────────────────────

watch(searchTerm, (val) => {
  // Prefix mode-switches are disabled inside the git sub-phase — a commit
  // message or branch name may legitimately start with > ! or @.
  if (isGitMode.value) return
  // Already in a PM mode — its query may legitimately contain any prefix char,
  // so don't re-interpret it. Backspace on an empty box exits the mode instead.
  if (isWikiMode.value || isKanbanMode.value || isArtifactMode.value || isInspectorMode.value)
    return
  if (!isCommandMode.value && !isTerminalMode.value && !isChatMode.value && val.startsWith('>')) {
    isCommandMode.value = true
    searchTerm.value = val.replace(/^>\s*/, '')
  }
  if (!isTerminalMode.value && !isChatMode.value && val.startsWith('!')) {
    isTerminalMode.value = true
    isCommandMode.value = false
    searchTerm.value = val.replace(/^!\s*/, '')
  }
  if (!isChatMode.value && val.startsWith('@')) {
    isChatMode.value = true
    isCommandMode.value = false
    isTerminalMode.value = false
    chat.reset()
    searchTerm.value = val.replace(/^@\s*/, '')
  }
  if (val.startsWith('?')) {
    clearAllModes()
    isWikiMode.value = true
    searchTerm.value = val.replace(/^\?\s*/, '')
  }
  if (val.startsWith('#')) {
    clearAllModes()
    isKanbanMode.value = true
    searchTerm.value = val.replace(/^#\s*/, '')
  }
  if (val.startsWith('~')) {
    clearAllModes()
    isArtifactMode.value = true
    searchTerm.value = val.replace(/^~\s*/, '')
  }
})

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Backspace' && searchTerm.value === '') {
    if (isGitMode.value) {
      git.exit()
    } else if (isChatMode.value) {
      if (chatPhase.value === 'prompt') {
        chat.unchip()
      } else {
        isChatMode.value = false
      }
    } else if (isWikiMode.value) {
      isWikiMode.value = false
      asyncGroups.value = []
    } else if (isKanbanMode.value) {
      isKanbanMode.value = false
      asyncGroups.value = []
    } else if (isArtifactMode.value) {
      isArtifactMode.value = false
      asyncGroups.value = []
    } else if (isInspectorMode.value) {
      isInspectorMode.value = false
      asyncGroups.value = []
    } else if (isTerminalMode.value) {
      isTerminalMode.value = false
    } else if (isCommandMode.value) {
      isCommandMode.value = false
    }
  }
  const query = searchTerm.value.trim()
  if (e.key === 'Enter' && isGitMode.value && gitPhase.value === 'text' && query) {
    e.preventDefault()
    e.stopPropagation()
    git.submitText(query)
  }
  if (e.key === 'Enter' && isGitMode.value && gitPhase.value === 'confirm') {
    e.preventDefault()
    e.stopPropagation()
    git.submitConfirm()
  }
  if (e.key === 'Enter' && isTerminalMode.value && query) {
    e.preventDefault()
    e.stopPropagation()
    terminal.run(query)
  }
  if (e.key === 'Enter' && isChatMode.value && chatPhase.value === 'prompt' && query) {
    e.preventDefault()
    e.stopPropagation()
    void chat.run(query)
  }
  if (e.key === 'Tab' && isChatMode.value && chatPhase.value === 'agent') {
    e.preventDefault()
    e.stopPropagation()
    const top = chat.filteredAgents.value[0]
    if (top) chat.chip(top)
  }
}

// ── Open / mode-prop changes ───────────────────────────────────────────────

watch(() => props.mode, resetTo)

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) return
    resetTo(props.mode)
    await files.load()
  }
)

// Debounced async search for the PM modes. The sync `groups` computed stays
// authoritative for every other mode; only wiki/kanban/artifact resolve
// through here into `asyncGroups`. A version token drops any batch that a newer
// query has already superseded, so fast typing never flashes stale results.
// `modelValue` is watched too: reopening in the same scope with an empty box
// changes neither of the others, and `resetTo` has just cleared the results.
watch(
  [searchTerm, currentMode, () => props.modelValue],
  ([query, mode, open]) => {
    if (!open) return
    if (mode !== 'wiki' && mode !== 'kanban' && mode !== 'artifact' && mode !== 'inspector') {
      asyncGroups.value = []
      asyncLoading.value = false
      if (asyncDebounceTimer) {
        clearTimeout(asyncDebounceTimer)
        asyncDebounceTimer = null
      }
      return
    }
    const version = ++asyncSearchVersion
    asyncLoading.value = true
    if (asyncDebounceTimer) clearTimeout(asyncDebounceTimer)
    asyncDebounceTimer = setTimeout(
      () => {
        asyncModes[mode]
          .search(query.trim())
          .then((results) => {
            if (asyncSearchVersion !== version) return
            asyncGroups.value = results
            asyncLoading.value = false
          })
          .catch(() => {
            // A failed search (e.g. wiki index unavailable) shows as no results.
            if (asyncSearchVersion !== version) return
            asyncGroups.value = []
            asyncLoading.value = false
          })
      },
      query.trim() ? 120 : 0
    )
  },
  { immediate: true }
)

function onSelect(): void {
  // Items handle their own onSelect; this is a fallback
}
</script>
