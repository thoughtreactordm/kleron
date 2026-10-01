<template>
  <UModal
    :open="modelValue"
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
            isArtifactMode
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
                class="text-[11px] gap-1"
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
                class="flex items-center gap-1 px-1 text-[11px] text-dimmed"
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
import { ref, computed, watch, watchEffect, nextTick, useTemplateRef } from 'vue'
import { useCommandRegistry } from '../composables/useCommandRegistry'
import { bindingToKbds, useShortcuts } from '../composables/useShortcuts'
import type { ShortcutAction } from '@shared/shortcuts'
import { useFileOpen } from '../composables/useFileOpen'
import { useAgentConfig } from '../composables/useAgentConfig'
import { useAntigravityModels } from '../composables/useAntigravityModels'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { BRAND_CAPABILITY, CAPABILITY_META } from '@shared/capabilities'
import { agentBrandLabel } from '@shared/agentBrands'
import { useKickoff } from '../composables/useKickoff'
import { useAppStore } from '../stores/app'
import { useWorkspaceStore } from '../stores/workspace'
import { useChatStore } from '../stores/chat'
import { useTerminalStore } from '../stores/terminal'
import { useLayoutStore } from '../stores/layout'
import { useGitStore } from '../stores/git'
import { useKanbanStore } from '../stores/kanban'
import { useWikiPanel } from '../composables/useWikiPanel'
import { useWikiIndex } from '../composables/useWikiIndex'
import { useArtifactPanel } from '../composables/useArtifactPanel'
import { useKanbanSidePanel } from '../composables/useKanbanSidePanel'
import { useOuroPaletteCommands } from '../composables/useOuroPaletteCommands'
import {
  runCheckout,
  runMerge,
  runRebase,
  runCreateBranch,
  runCommit,
  runDiscardAll
} from '../composables/useGitCommands'
import { join } from 'path-browserify'
import { isPopoutWindow, popoutHostPanelId } from '@renderer/utils/popout'
import { CATEGORY_ORDER, type CommandCategory, type Command } from '@shared/commands'
import type { AgentConfig } from '@renderer/types'
import type { ArtifactMeta } from '@shared/artifacts'
import type { WikiSearchResult, WikiDoc } from '@shared/wiki'
import type { KanbanCard } from '@shared/kanban'

// ---------------------------------------------------------------------------
// Fuzzy match — returns a score > 0 on match, 0 on miss.
// ---------------------------------------------------------------------------

function fuzzyScore(query: string, text: string): number {
  if (!query) return 1
  const q = query.toLowerCase()
  const t = text.toLowerCase()

  if (t.includes(q)) return 200 + (q.length / t.length) * 100

  let qi = 0
  let score = 0
  let prevMatchIdx = -2
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += ti === prevMatchIdx + 1 ? 10 : 1
      if (ti === 0 || t[ti - 1] === ' ' || t[ti - 1] === ':' || t[ti - 1] === '-') score += 5
      prevMatchIdx = ti
      qi++
    }
  }
  return qi === q.length ? score : 0
}

// ---------------------------------------------------------------------------
// Per-project recents — localStorage keyed by project path + mode
// ---------------------------------------------------------------------------

const MAX_RECENTS = 10

type PaletteMode = 'file' | 'command' | 'terminal' | 'chat' | 'wiki' | 'kanban' | 'artifact'

const BRAND_BADGE_COLORS: Record<string, string> = {
  claude: 'primary',
  openai: 'success',
  cursor: 'secondary',
  ollama: 'neutral',
  antigravity: 'info',
  openrouter: 'neutral',
  'vercel-gateway': 'neutral',
  kimi: 'neutral'
}

function recentsKey(projectPath: string, mode: PaletteMode): string {
  return `aub-recents-${mode}:${projectPath}`
}

function getRecents(projectPath: string | undefined, mode: PaletteMode): string[] {
  if (!projectPath) return []
  try {
    const raw = localStorage.getItem(recentsKey(projectPath, mode))
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

function pushRecent(projectPath: string | undefined, mode: PaletteMode, id: string): void {
  if (!projectPath) return
  const key = recentsKey(projectPath, mode)
  const list = getRecents(projectPath, mode).filter((x) => x !== id)
  list.unshift(id)
  localStorage.setItem(key, JSON.stringify(list.slice(0, MAX_RECENTS)))
}

const props = defineProps<{
  modelValue: boolean
  mode: PaletteMode
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { commands } = useCommandRegistry()
const { resolve: resolveShortcut } = useShortcuts()
const { openFile } = useFileOpen()
const { agents } = useAgentConfig()
const antigravity = useAntigravityModels()
const capStore = useCapabilitiesStore()
const { kickoff } = useKickoff()
const store = useAppStore()
const workspaceStore = useWorkspaceStore()
const chatStore = useChatStore()
const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()
// Commands for turned-off panels and Editor Mode aren't offered (WS24-2/3).
const offeredCommands = computed(() =>
  commands.value.filter((cmd) => layoutStore.isCommandOffered(cmd.id))
)
const gitStore = useGitStore()
const kanbanStore = useKanbanStore()
const { openWiki } = useWikiPanel()
const wikiIndex = useWikiIndex()
const { openArtifact } = useArtifactPanel()
const kanbanSidePanel = useKanbanSidePanel()
const ouro = useOuroPaletteCommands()

// ── Pop-out routing ─────────────────────────────────────────────────────────
// In a pop-out window the command registry is unwired and there's no dock, so an
// action only runs locally when it targets the pop-out's own hosted panel;
// everything else is forwarded to the main window (see `PopoutDispatch`).
const isPopout = isPopoutWindow()
const popoutHost = popoutHostPanelId()
// Panels that can display a file the file-open router lands on — a file-mode
// selection runs locally when the pop-out hosts one of these.
const FILE_DISPLAY_HOSTS = new Set(['editor', 'markdown', 'wiki'])

const searchTerm = ref('')
const isCommandMode = ref(false)
const isTerminalMode = ref(false)
const isChatMode = ref(false)
const chatPhase = ref<'agent' | 'prompt'>('agent')
const chatSelectedAgent = ref<AgentConfig | null>(null)

// ── PM search modes (wiki / kanban / artifact) ───────────────────────────────
// Prefix-entered like the others (? wiki, # kanban, ~ artifact). Unlike the
// existing modes their result sets are resolved asynchronously (a wiki
// full-text search hits the main process), so they render from `asyncGroups`
// rather than the synchronous `groups` computed — see the debounced watcher.
const isWikiMode = ref(false)
const isKanbanMode = ref(false)
const isArtifactMode = ref(false)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const asyncGroups = ref<any[]>([])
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
}

// ── Git sub-phase state ──────────────────────────────────────────────────────
// Reached only from command mode: selecting an input/confirm git command enters
// a sub-phase that collects a branch pick, free text, or a confirmation before
// running the op. Mirrors the chat agent→prompt two-phase pattern.
type GitPhase = 'none' | 'branch' | 'text' | 'confirm'
type GitOp = 'checkout' | 'merge' | 'rebase' | 'create-branch' | 'commit' | 'discard-all'

const gitPhase = ref<GitPhase>('none')
const gitOp = ref<GitOp | null>(null)
const isGitMode = computed(() => gitPhase.value !== 'none')
const gitOpMeta = computed(() => (gitOp.value ? GIT_OP_META[gitOp.value] : null))

/** Git command ids that need input/confirmation — intercepted into the sub-phase. */
const GIT_INPUT_OPS: Record<string, GitOp> = {
  'git:checkout-branch': 'checkout',
  'git:merge': 'merge',
  'git:rebase': 'rebase',
  'git:create-branch': 'create-branch',
  'git:commit': 'commit',
  'git:discard-all': 'discard-all'
}

const GIT_OP_META: Record<GitOp, { label: string; icon: string }> = {
  checkout: { label: 'Checkout', icon: 'i-lucide-git-branch' },
  merge: { label: 'Merge', icon: 'i-lucide-git-merge' },
  rebase: { label: 'Rebase', icon: 'i-lucide-git-pull-request-arrow' },
  'create-branch': { label: 'New Branch', icon: 'i-lucide-git-branch-plus' },
  commit: { label: 'Commit', icon: 'i-lucide-git-commit-horizontal' },
  'discard-all': { label: 'Discard', icon: 'i-lucide-trash-2' }
}
const isLoadingFiles = ref(false)
const allFiles = ref<string[]>([])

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

// ── Mode resolution ────────────────────────────────────────────────────────

const currentMode = computed<PaletteMode | 'git'>(() => {
  if (isGitMode.value) return 'git'
  if (isWikiMode.value) return 'wiki'
  if (isKanbanMode.value) return 'kanban'
  if (isArtifactMode.value) return 'artifact'
  if (isChatMode.value) return 'chat'
  if (isTerminalMode.value) return 'terminal'
  return isCommandMode.value ? 'command' : 'file'
})

/** Modes whose result set is resolved asynchronously into `asyncGroups`. */
const isAsyncMode = computed(
  () =>
    currentMode.value === 'wiki' ||
    currentMode.value === 'kanban' ||
    currentMode.value === 'artifact'
)

const effectiveQuery = computed(() => searchTerm.value)

const placeholder = computed(() => {
  if (currentMode.value === 'git') {
    if (gitPhase.value === 'branch') return 'Select branch…'
    if (gitPhase.value === 'text') {
      return gitOp.value === 'commit' ? 'Commit message…' : 'New branch name…'
    }
    return 'Discard ALL changes? Enter to confirm'
  }
  if (currentMode.value === 'chat') {
    return chatPhase.value === 'agent' ? 'Select model…' : 'Enter prompt…'
  }
  if (currentMode.value === 'wiki') return 'Search wiki docs…'
  if (currentMode.value === 'kanban') return 'Search kanban cards…'
  if (currentMode.value === 'artifact') return 'Search artifacts…'
  if (currentMode.value === 'terminal') return 'Run in terminal…'
  return currentMode.value === 'command' ? 'Search commands…' : 'Search files…'
})

const emptyLabel = computed(() => {
  if (currentMode.value === 'git') {
    if (gitPhase.value === 'branch') return 'No branches found'
    if (gitPhase.value === 'text') {
      return gitOp.value === 'commit' ? 'Type a commit message' : 'Type a branch name'
    }
    return ''
  }
  if (currentMode.value === 'chat') {
    return chatPhase.value === 'agent' ? 'Type to filter models' : 'Type a prompt for the agent'
  }
  if (currentMode.value === 'wiki') return 'No wiki docs found'
  if (currentMode.value === 'kanban') return 'No kanban cards found'
  if (currentMode.value === 'artifact') return 'No artifacts found'
  if (currentMode.value === 'terminal') return 'Type a command to run'
  return currentMode.value === 'command' ? 'No commands match' : 'No files found'
})

const paletteUi = computed(() => {
  return { viewport: 'max-h-[min(400px,50vh)]', footer: 'px-1.5 py-1' }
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
  gitPhase.value = 'none'
  gitOp.value = null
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
  if (isWikiMode.value || isKanbanMode.value || isArtifactMode.value) return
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
    chatPhase.value = 'agent'
    antigravity.ensureModelsLoaded()
    chatSelectedAgent.value = null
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
      exitGitPhase()
    } else if (isChatMode.value) {
      if (chatPhase.value === 'prompt') {
        unchipAgent()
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
    } else if (isTerminalMode.value) {
      isTerminalMode.value = false
    } else if (isCommandMode.value) {
      isCommandMode.value = false
    }
  }
  if (
    e.key === 'Enter' &&
    isGitMode.value &&
    gitPhase.value === 'text' &&
    searchTerm.value.trim()
  ) {
    e.preventDefault()
    e.stopPropagation()
    submitGitText(searchTerm.value.trim())
  }
  if (e.key === 'Enter' && isGitMode.value && gitPhase.value === 'confirm') {
    e.preventDefault()
    e.stopPropagation()
    submitGitConfirm()
  }
  if (e.key === 'Enter' && isTerminalMode.value && searchTerm.value.trim()) {
    e.preventDefault()
    e.stopPropagation()
    runTerminalCommand(searchTerm.value.trim())
  }
  if (
    e.key === 'Enter' &&
    isChatMode.value &&
    chatPhase.value === 'prompt' &&
    searchTerm.value.trim()
  ) {
    e.preventDefault()
    e.stopPropagation()
    runChatCommand(searchTerm.value.trim())
  }
  if (e.key === 'Tab' && isChatMode.value && chatPhase.value === 'agent') {
    e.preventDefault()
    e.stopPropagation()
    const top = filteredAgents.value[0]
    if (top) chipAgent(top)
  }
}

// ── Watch mode prop changes ────────────────────────────────────────────────

watch(
  () => props.mode,
  (newMode) => {
    clearAllModes()
    isCommandMode.value = newMode === 'command'
    isTerminalMode.value = newMode === 'terminal'
    isChatMode.value = newMode === 'chat'
    isWikiMode.value = newMode === 'wiki'
    isKanbanMode.value = newMode === 'kanban'
    isArtifactMode.value = newMode === 'artifact'
    if (newMode === 'chat') {
      chatPhase.value = 'agent'
      antigravity.ensureModelsLoaded()
      chatSelectedAgent.value = null
    }
    gitPhase.value = 'none'
    gitOp.value = null
    searchTerm.value = ''
    asyncGroups.value = []
    asyncLoading.value = false
  },
  { immediate: false }
)

// ── Watch open state ───────────────────────────────────────────────────────

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) return
    clearAllModes()
    isCommandMode.value = props.mode === 'command'
    isTerminalMode.value = props.mode === 'terminal'
    isChatMode.value = props.mode === 'chat'
    isWikiMode.value = props.mode === 'wiki'
    isKanbanMode.value = props.mode === 'kanban'
    isArtifactMode.value = props.mode === 'artifact'
    if (props.mode === 'chat') {
      chatPhase.value = 'agent'
      antigravity.ensureModelsLoaded()
      chatSelectedAgent.value = null
    }
    gitPhase.value = 'none'
    gitOp.value = null
    searchTerm.value = ''
    asyncGroups.value = []
    asyncLoading.value = false

    // Refresh Ouro loops/runs so the command-mode entries are current.
    void ouro.refresh()

    // Load file list when palette opens
    if (store.currentProject?.path) {
      isLoadingFiles.value = true
      try {
        allFiles.value = await window.api.fsListAllFiles(store.currentProject.path)
      } catch {
        allFiles.value = []
      } finally {
        isLoadingFiles.value = false
      }
    }
  }
)

// ── Terminal execution ─────────────────────────────────────────────────────

function runTerminalCommand(command: string): void {
  const projectPath = store.currentProject?.path ?? ''
  pushRecent(projectPath || undefined, 'terminal', command)

  // Local in a terminal pop-out (its own per-window terminal store shows the
  // tab); otherwise there's no terminal here to run in, so route to the main
  // window.
  if (isPopout && popoutHost !== 'terminal') {
    void window.api.popoutDispatch({ kind: 'terminal', command })
    emit('update:modelValue', false)
    return
  }

  // New terminals default to the active repo (WS19-13).
  terminalStore.openTab({ cwd: workspaceStore.activeRepoPath ?? projectPath, command })
  layoutStore.ensurePanel('terminal')

  emit('update:modelValue', false)
}

// ── Chat mode — agent selection + prompt execution ────────────────────────

const filteredAgents = computed(() => {
  if (!isChatMode.value || chatPhase.value !== 'agent') return []
  const query = effectiveQuery.value.toLowerCase().trim()
  if (!query) return agents.value

  return agents.value
    .map((agent) => ({
      agent,
      score: Math.max(
        fuzzyScore(query, agent.label),
        fuzzyScore(query, agent.brand ?? ''),
        fuzzyScore(query, agent.id)
      )
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ agent }) => agent)
})

watch(filteredAgents, (list) => {
  if (
    isChatMode.value &&
    chatPhase.value === 'agent' &&
    effectiveQuery.value.trim() &&
    list.length === 1
  ) {
    nextTick(() => chipAgent(list[0]))
  }
})

function chipAgent(agent: AgentConfig): void {
  chatSelectedAgent.value = agent
  chatPhase.value = 'prompt'
  searchTerm.value = ''
  nextTick(measureBadgePad)
}

function unchipAgent(): void {
  chatSelectedAgent.value = null
  chatPhase.value = 'agent'
  antigravity.ensureModelsLoaded()
  searchTerm.value = ''
  nextTick(measureBadgePad)
}

async function runChatCommand(prompt: string): Promise<void> {
  const agent = chatSelectedAgent.value
  if (!agent) return

  const projectPath = store.currentProject?.path ?? ''
  pushRecent(projectPath || undefined, 'chat', prompt)

  emit('update:modelValue', false)

  // A kickoff's agent runs surface in the main window's terminal/agents panels,
  // and the pop-out doesn't wire the chat store — always run it in the main
  // window, which keeps its own effort/fafo defaults.
  if (isPopout) {
    void window.api.popoutDispatch({ kind: 'chat', agentId: agent.id, prompt })
    return
  }

  await kickoff({
    agent,
    source: 'chat',
    prompt,
    effort: chatStore.effectiveEffortFor(chatStore.currentConversationId),
    fafo: chatStore.fafoMode
  })

  layoutStore.ensurePanel('terminal')
}

// ── Git sub-phase — branch pick / text entry / confirm ──────────────────────

function enterGitPhase(id: string): void {
  const op = GIT_INPUT_OPS[id]
  if (!op) return
  gitOp.value = op
  gitPhase.value =
    op === 'discard-all' ? 'confirm' : op === 'create-branch' || op === 'commit' ? 'text' : 'branch'
  searchTerm.value = ''
  // Refresh branch data so the picker reflects branches created elsewhere.
  if (gitPhase.value === 'branch') void gitStore.refreshPanel()
  nextTick(measureBadgePad)
}

function exitGitPhase(): void {
  gitPhase.value = 'none'
  gitOp.value = null
  searchTerm.value = ''
  nextTick(measureBadgePad)
}

function submitGitBranch(branch: string): void {
  const op = gitOp.value
  emit('update:modelValue', false)
  if (op === 'checkout') void runCheckout(branch)
  else if (op === 'merge') void runMerge(branch)
  else if (op === 'rebase') void runRebase(branch)
}

function submitGitText(value: string): void {
  const op = gitOp.value
  emit('update:modelValue', false)
  if (op === 'create-branch') void runCreateBranch(value)
  else if (op === 'commit') void runCommit(value)
}

function submitGitConfirm(): void {
  emit('update:modelValue', false)
  void runDiscardAll()
}

// ── Command selection ────────────────────────────────────────────────────────
// Git commands that need input/confirmation enter the in-palette sub-phase and
// keep the palette open; everything else runs its action and closes.

function runCommand(cmd: Command): void {
  pushRecent(store.currentProject?.path, 'command', cmd.id)
  // No command's action is wired in a pop-out, and the git sub-phases collect
  // input against a git panel the pop-out lacks — run every command in the main
  // window, where it (and any follow-up UI it opens) is fully wired.
  if (isPopout) {
    void window.api.popoutDispatch({ kind: 'command', commandId: cmd.id })
    emit('update:modelValue', false)
    return
  }
  if (GIT_INPUT_OPS[cmd.id]) {
    enterGitPhase(cmd.id)
    return
  }
  cmd.action()
  emit('update:modelValue', false)
}

// ── Ouro loop commands (WS16-5) ──────────────────────────────────────────────
// Dynamic command-mode entries: one Run per loop graph, plus pause/resume/stop/
// kill per active run. Fire the action and close, mirroring runCommand.

function runOuroAction(action: () => Promise<void>): void {
  void action()
  emit('update:modelValue', false)
}

type OuroItem = {
  id: string
  label: string
  icon: string
  suffix?: string
  disabled?: boolean
  onSelect: () => void
}

/**
 * Build the "Ouro Loops" group for command mode. Entries are always present
 * (never hidden) — an action invalid for a run's current state renders disabled
 * with a reason, since a missing entry reads as a bug mid-flight.
 */
function buildOuroGroup(query: string): {
  id: string
  label: string
  ignoreFilter: boolean
  items: OuroItem[]
} | null {
  const items: OuroItem[] = []

  // Run — one per loop graph. Disabled while a run for that graph is live.
  for (const graph of ouro.graphs.value) {
    const live = ouro.liveRunForGraph(graph.id)
    items.push({
      id: `ouro-run-${graph.id}`,
      label: `Ouro: Run "${graph.name}"`,
      icon: 'i-lucide-play',
      suffix: live ? 'already running' : undefined,
      disabled: !!live,
      onSelect: () => runOuroAction(() => ouro.runLoop(graph))
    })
  }

  // Pause / resume / stop / kill — one set per active run.
  for (const run of ouro.activeRuns.value) {
    const name = ouro.graphs.value.find((g) => g.id === run.graphId)?.name ?? run.graphId
    const tag = `#${run.id.slice(-4)} · iter ${run.state.iteration}`
    const status = run.state.status

    if (status === 'paused') {
      items.push({
        id: `ouro-resume-${run.id}`,
        label: `Ouro: Resume "${name}"`,
        icon: 'i-lucide-play',
        suffix: tag,
        onSelect: () => runOuroAction(() => ouro.resumeRun(run))
      })
    } else {
      items.push({
        id: `ouro-pause-${run.id}`,
        label: `Ouro: Pause "${name}"`,
        icon: 'i-lucide-pause',
        suffix: status === 'running' ? tag : `${tag} · awaiting remote`,
        disabled: status !== 'running',
        onSelect: () => runOuroAction(() => ouro.pauseRun(run))
      })
    }

    items.push({
      id: `ouro-stop-${run.id}`,
      label: `Ouro: Stop "${name}"`,
      icon: 'i-lucide-square',
      suffix: tag,
      onSelect: () => runOuroAction(() => ouro.stopRun(run))
    })
    items.push({
      id: `ouro-kill-${run.id}`,
      label: `Ouro: Kill "${name}"`,
      icon: 'i-lucide-octagon-x',
      suffix: `${tag} · force`,
      onSelect: () => runOuroAction(() => ouro.killRun(run))
    })
  }

  if (!items.length) return null

  const filtered = query ? items.filter((it) => fuzzyScore(query, it.label) > 0) : items
  if (!filtered.length) return null

  return { id: 'ouro-loops', label: 'Ouro Loops', ignoreFilter: true, items: filtered }
}

// ── Groups ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const groups = computed((): any[] => {
  // PM modes resolve asynchronously into `asyncGroups`; every other mode is
  // built synchronously below.
  if (isAsyncMode.value) return asyncGroups.value
  if (currentMode.value === 'git') {
    const result: { id: string; label: string; ignoreFilter: boolean; items: unknown[] }[] = []

    if (gitPhase.value === 'branch') {
      const current = gitStore.branch
      const query = effectiveQuery.value.trim()

      const filterAndScore = (names: string[]): string[] =>
        names
          .filter((n) => n !== current)
          .map((n) => ({ n, score: fuzzyScore(query, n) }))
          .filter(({ score }) => score > 0)
          .sort((a, b) => b.score - a.score)
          .map(({ n }) => n)

      const local = filterAndScore(gitStore.branches.local)
      const remote = filterAndScore(gitStore.branches.remote)

      if (local.length) {
        result.push({
          id: 'git-branches-local',
          label: 'Local Branches',
          ignoreFilter: true,
          items: local.map((n) => ({
            id: `git-branch-local-${n}`,
            label: n,
            icon: 'i-lucide-git-branch',
            onSelect: () => submitGitBranch(n)
          }))
        })
      }
      if (remote.length) {
        result.push({
          id: 'git-branches-remote',
          label: 'Remote Branches',
          ignoreFilter: true,
          items: remote.map((n) => ({
            id: `git-branch-remote-${n}`,
            label: n,
            icon: 'i-lucide-cloud',
            onSelect: () => submitGitBranch(n)
          }))
        })
      }
      return result
    }

    if (gitPhase.value === 'confirm') {
      return [
        {
          id: 'git-confirm',
          label: 'Confirm',
          ignoreFilter: true,
          items: [
            {
              id: 'git-discard-confirm',
              label: 'Discard ALL changes — this cannot be undone',
              icon: 'i-lucide-trash-2',
              onSelect: () => submitGitConfirm()
            }
          ]
        }
      ]
    }

    // text phase — no list; Enter submits via onKeydown
    return result
  }

  if (currentMode.value === 'terminal') {
    const projectPath = store.currentProject?.path
    const query = effectiveQuery.value.trim()
    const result: { id: string; label: string; ignoreFilter: boolean; items: unknown[] }[] = []

    if (!query) {
      const recentCmds = getRecents(projectPath, 'terminal')
      if (recentCmds.length) {
        result.push({
          id: 'recent-terminal',
          label: 'Recent',
          ignoreFilter: true,
          items: recentCmds.map((cmd) => ({
            id: `recent-term-${cmd}`,
            label: cmd,
            icon: 'i-lucide-terminal',
            onSelect: () => runTerminalCommand(cmd)
          }))
        })
      }
    }

    return result
  }

  if (currentMode.value === 'chat') {
    const projectPath = store.currentProject?.path
    const result: { id: string; label: string; ignoreFilter: boolean; items: unknown[] }[] = []

    if (chatPhase.value === 'agent') {
      const byBrand = new Map<string, AgentConfig[]>()
      for (const agent of filteredAgents.value) {
        const brand = agent.brand ?? 'other'
        const list = byBrand.get(brand) ?? []
        list.push(agent)
        byBrand.set(brand, list)
      }

      for (const [brand, brandAgents] of byBrand) {
        const cap = BRAND_CAPABILITY[brand as keyof typeof BRAND_CAPABILITY]
        const available = !cap || capStore.isAvailable(cap)
        const brandLabel = agentBrandLabel(brand)
        result.push({
          id: `brand-${brand}`,
          label: brandLabel,
          ignoreFilter: true,
          // Missing CLI → a single disabled row instead of the full model list.
          items:
            !available && cap
              ? [
                  {
                    id: `brand-${brand}-unavailable`,
                    label: `${brandLabel} · not installed`,
                    icon: brandAgents[0]?.icon ?? 'i-lucide-bot',
                    disabled: true,
                    suffix: CAPABILITY_META[cap].hint,
                    onSelect: () => {}
                  }
                ]
              : brandAgents.map((agent) => ({
                  id: agent.id,
                  label: agent.label,
                  icon: agent.icon ?? 'i-lucide-bot',
                  suffix: agent.brand ? agentBrandLabel(agent.brand) : undefined,
                  onSelect: () => chipAgent(agent)
                }))
        })
      }
    } else {
      const query = effectiveQuery.value.trim()
      if (!query) {
        const recentPrompts = getRecents(projectPath, 'chat')
        if (recentPrompts.length) {
          result.push({
            id: 'recent-chat',
            label: 'Recent',
            ignoreFilter: true,
            items: recentPrompts.map((prompt) => ({
              id: `recent-chat-${prompt}`,
              label: prompt,
              icon: 'i-lucide-message-square',
              onSelect: () => runChatCommand(prompt)
            }))
          })
        }
      }
    }

    return result
  }

  if (currentMode.value === 'command') {
    const query = effectiveQuery.value.toLowerCase()

    const scored = offeredCommands.value
      .map((cmd) => {
        const labelScore = fuzzyScore(query, cmd.label)
        const catScore = fuzzyScore(query, cmd.category) * 0.5
        return { cmd, score: Math.max(labelScore, catScore) }
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)

    const byCategory = new Map<CommandCategory, typeof scored>()
    for (const item of scored) {
      const cat = item.cmd.category
      let bucket = byCategory.get(cat)
      if (!bucket) {
        bucket = []
        byCategory.set(cat, bucket)
      }
      bucket.push(item)
    }

    const projectPath = store.currentProject?.path

    const result: { id: string; label: string; ignoreFilter: boolean; items: unknown[] }[] = []

    // Show recent commands when query is empty
    if (!query) {
      const recentIds = getRecents(projectPath, 'command')
      if (recentIds.length) {
        const cmdMap = new Map(offeredCommands.value.map((c) => [c.id, c]))
        const recentItems = recentIds.map((id) => cmdMap.get(id)).filter((c) => c != null)
        if (recentItems.length) {
          result.push({
            id: 'recent-commands',
            label: 'Recent',
            ignoreFilter: true,
            items: recentItems.map((cmd) => ({
              id: `recent-${cmd.id}`,
              label: cmd.label,
              icon: cmd.icon,
              kbds: cmd.shortcut ? bindingToKbds(cmd.shortcut) : undefined,
              onSelect: () => runCommand(cmd)
            }))
          })
        }
      }
    }

    // Dynamic Ouro loop/run controls (WS16-5) surface above the static categories.
    const ouroGroup = buildOuroGroup(query)
    if (ouroGroup) result.push(ouroGroup)

    for (const cat of CATEGORY_ORDER) {
      const bucket = byCategory.get(cat)
      if (!bucket?.length) continue
      result.push({
        id: `category-${cat.toLowerCase()}`,
        label: cat,
        ignoreFilter: true,
        items: bucket.map(({ cmd }) => ({
          id: cmd.id,
          label: cmd.label,
          icon: cmd.icon,
          kbds: cmd.shortcut ? bindingToKbds(cmd.shortcut) : undefined,
          onSelect: () => runCommand(cmd)
        }))
      })
    }

    return result
  }

  // File mode
  const projectPath = store.currentProject?.path
  const query = effectiveQuery.value.toLowerCase()

  const fileGroups: { id: string; label: string; ignoreFilter?: boolean; items: unknown[] }[] = []

  // Show recent files when query is empty
  if (!query) {
    const recentPaths = getRecents(projectPath, 'file')
    if (recentPaths.length) {
      const fileSet = new Set(allFiles.value)
      const validRecents = recentPaths.filter((p) => fileSet.has(p))
      if (validRecents.length) {
        fileGroups.push({
          id: 'recent-files',
          label: 'Recent',
          ignoreFilter: true,
          items: validRecents.map((relPath) => {
            const filename = relPath.split('/').pop() ?? relPath
            return {
              id: `recent-${relPath}`,
              label: filename,
              suffix: relPath,
              onSelect: () => openFileResult(relPath)
            }
          })
        })
      }
    }
  }

  const filtered = query
    ? allFiles.value.filter((f) => f.toLowerCase().includes(query))
    : allFiles.value.slice(0, 50)
  fileGroups.push({
    id: 'files',
    label: query ? 'Files' : 'All Files',
    items: filtered.map((relPath) => {
      const filename = relPath.split('/').pop() ?? relPath
      return {
        id: relPath,
        label: filename,
        suffix: relPath,
        onSelect: () => openFileResult(relPath)
      }
    })
  })

  return fileGroups
})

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

// ── Selection handling ─────────────────────────────────────────────────────

async function openFileResult(relPath: string): Promise<void> {
  // Before the close: the restore fires on unmount, and the read below may not
  // have resolved by then.
  focusHandedOff = true
  emit('update:modelValue', false)
  const projectPath = store.currentProject?.path
  if (!projectPath) return

  pushRecent(projectPath, 'file', relPath)

  // A popped-out editor (or markdown/wiki) opens the file into itself — its
  // per-window code store backs the panel, so `openFile` lands here. A pop-out
  // that can't display the file has nowhere local to put it: route to main.
  if (isPopout && !FILE_DISPLAY_HOSTS.has(popoutHost ?? '')) {
    void window.api.popoutDispatch({ kind: 'file', relPath })
    return
  }

  const absolutePath = join(projectPath, relPath)
  try {
    // The palette is a keyboard flow end to end; landing in the editor unable
    // to type is the one step that broke it.
    await openFile(absolutePath, { focus: true })
  } catch (err) {
    // Usually an unreadable file; log it rather than swallow — a silent failure
    // here reads as "the palette does nothing".
    console.error('[CommandPalette] failed to open file:', absolutePath, err)
  }
}

// ── PM result selection (wiki / kanban / artifact) ──────────────────────────
// Each opens the item in its home panel. In a pop-out (no dock) the open is
// forwarded to the fully-wired main window, matching the file/terminal/chat
// pop-out routing above.

function openWikiResult(name: string): void {
  const projectPath = store.currentProject?.path
  pushRecent(projectPath, 'wiki', name)
  focusHandedOff = true
  emit('update:modelValue', false)
  // wikiSearch/recents carry the vault-relative name; resolve it to the
  // absolute on-disk path the wiki panel opens (same as WikiSearchPopover).
  const entry = wikiIndex.entryFor(name)
  const path = entry ? wikiIndex.pathForEntry(entry) : null
  if (!path) return
  if (isPopout) {
    void window.api.popoutDispatch({ kind: 'wiki', path })
    return
  }
  openWiki(path)
}

function openKanbanResult(taskId: string): void {
  const projectPath = store.currentProject?.path
  pushRecent(projectPath, 'kanban', taskId)
  emit('update:modelValue', false)
  if (isPopout) {
    void window.api.popoutDispatch({ kind: 'kanban', taskId })
    return
  }
  layoutStore.ensurePanel('kanban')
  kanbanSidePanel.openCard(taskId)
}

function openArtifactResult(meta: ArtifactMeta): void {
  const projectPath = store.currentProject?.path
  pushRecent(projectPath, 'artifact', meta.id)
  focusHandedOff = true
  emit('update:modelValue', false)
  if (isPopout) {
    void window.api.popoutDispatch({ kind: 'artifact', id: meta.id, title: meta.title })
    return
  }
  void openArtifact({ id: meta.id, title: meta.title })
}

// ── Async result resolution ─────────────────────────────────────────────────
// wiki hits the main-process full-text index; kanban/artifact filter data
// that's already local. All three return the palette group shape and are
// driven by the debounced watcher below (never called synchronously).

function kanbanItem(c: KanbanCard): Record<string, unknown> {
  return {
    id: c.taskId,
    label: c.title,
    suffix: formatKanbanSuffix(c),
    icon: 'i-lucide-square-kanban',
    onSelect: () => openKanbanResult(c.taskId)
  }
}

function artifactItem(a: ArtifactMeta): Record<string, unknown> {
  return {
    id: a.id,
    label: a.title || a.id,
    suffix: formatArtifactSuffix(a),
    icon: artifactIcon(a.type),
    onSelect: () => openArtifactResult(a)
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function runAsyncSearch(mode: PaletteMode, query: string): Promise<any[]> {
  const projectPath = store.currentProject?.path

  if (mode === 'wiki') {
    if (!query) {
      const recents = getRecents(projectPath, 'wiki')
      if (recents.length) {
        return [
          {
            id: 'recent-wiki',
            label: 'Recent',
            ignoreFilter: true,
            items: recents.map((name) => ({
              id: `recent-wiki-${name}`,
              label: name.split('/').pop()?.replace(/\.md$/, '') ?? name,
              suffix: name.split('/').slice(-2, -1)[0] ?? '',
              icon: 'i-lucide-file-text',
              onSelect: () => openWikiResult(name)
            }))
          }
        ]
      }
      // No recents yet — fall back to the most-recently-updated docs so the
      // mode isn't blank on entry (mirrors kanban/artifact).
      let docs: WikiDoc[]
      try {
        docs = await window.api.wikiList()
      } catch {
        return []
      }
      if (!docs.length) return []
      const top = [...docs].sort((a, b) => (a.updated < b.updated ? 1 : -1)).slice(0, 20)
      return [
        {
          id: 'wiki-all',
          label: 'Wiki',
          ignoreFilter: true,
          items: top.map((d) => ({
            id: `wiki-${d.name}`,
            label: d.title || d.name,
            suffix: d.name.split('/').slice(-2, -1)[0] ?? '',
            icon: 'i-lucide-file-text',
            onSelect: () => openWikiResult(d.name)
          }))
        }
      ]
    }
    const results: WikiSearchResult[] = await window.api.wikiSearch(query)
    if (!results.length) return []
    return [
      {
        id: 'wiki-results',
        label: 'Wiki',
        ignoreFilter: true,
        items: results.map((r) => ({
          id: `wiki-${r.name}`,
          label: r.title || r.name,
          suffix: r.excerpt || r.name,
          icon: 'i-lucide-file-text',
          onSelect: () => openWikiResult(r.name)
        }))
      }
    ]
  }

  if (mode === 'kanban') {
    // The board store only populates when the Kanban panel mounts; load it once
    // here so card search works even if the board was never opened this session.
    if (!kanbanStore.snapshot) {
      try {
        await kanbanStore.load()
      } catch {
        // board unreadable — fall through with whatever is loaded
      }
    }
    const cards = kanbanStore.allCards
    if (!query) {
      const recents = getRecents(projectPath, 'kanban')
      const cardMap = new Map(cards.map((c) => [c.taskId, c]))
      const validRecents = recents
        .map((id) => cardMap.get(id))
        .filter((c): c is KanbanCard => c != null)
      if (validRecents.length) {
        return [
          {
            id: 'recent-kanban',
            label: 'Recent',
            ignoreFilter: true,
            items: validRecents.map(kanbanItem)
          }
        ]
      }
      const topCards = cards.slice(0, 20)
      if (!topCards.length) return []
      return [
        { id: 'kanban-all', label: 'Cards', ignoreFilter: true, items: topCards.map(kanbanItem) }
      ]
    }
    const scored = cards
      .map((c) => ({
        card: c,
        score: fuzzyScore(query, [c.title, c.workstreamId ?? '', c.body ?? ''].join(' '))
      }))
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
    if (!scored.length) return []
    return [
      {
        id: 'kanban-results',
        label: 'Cards',
        ignoreFilter: true,
        items: scored.map(({ card }) => kanbanItem(card))
      }
    ]
  }

  // artifact
  let artifacts: ArtifactMeta[]
  try {
    artifacts = await window.api.artifactsList()
  } catch {
    return []
  }
  if (!query) {
    const recents = getRecents(projectPath, 'artifact')
    const artMap = new Map(artifacts.map((a) => [a.id, a]))
    const validRecents = recents
      .map((id) => artMap.get(id))
      .filter((a): a is ArtifactMeta => a != null)
    if (validRecents.length) {
      return [
        {
          id: 'recent-artifact',
          label: 'Recent',
          ignoreFilter: true,
          items: validRecents.map(artifactItem)
        }
      ]
    }
    const topArtifacts = artifacts.slice(0, 20)
    if (!topArtifacts.length) return []
    return [
      {
        id: 'artifact-all',
        label: 'Artifacts',
        ignoreFilter: true,
        items: topArtifacts.map(artifactItem)
      }
    ]
  }
  const scored = artifacts
    .map((a) => ({
      artifact: a,
      score: Math.max(fuzzyScore(query, a.title), fuzzyScore(query, a.id.toLowerCase()))
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
  if (!scored.length) return []
  return [
    {
      id: 'artifact-results',
      label: 'Artifacts',
      ignoreFilter: true,
      items: scored.map(({ artifact }) => artifactItem(artifact))
    }
  ]
}

function titleCase(s: string): string {
  return s
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/** e.g. `WS16-3 · In Progress` — workstream id + the card's column title. */
function formatKanbanSuffix(c: KanbanCard): string {
  const parts: string[] = []
  if (c.workstreamId) parts.push(c.workstreamId)
  const column = kanbanStore.columns.find((col) => col.id === c.status)
  parts.push(column?.title ?? titleCase(c.status))
  return parts.join(' · ')
}

function formatArtifactSuffix(a: ArtifactMeta): string {
  const dateStr = new Date(a.updated).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric'
  })
  return `${a.type} · ${dateStr}`
}

function artifactIcon(type: string): string {
  switch (type) {
    case 'html':
      return 'i-lucide-globe'
    case 'svg':
      return 'i-lucide-image'
    case 'mermaid':
      return 'i-lucide-git-graph'
    case 'markdown':
      return 'i-lucide-file-text'
    default:
      return 'i-lucide-file'
  }
}

// Debounced async search for the PM modes. The sync `groups` computed stays
// authoritative for every existing mode; only wiki/kanban/artifact resolve
// through here into `asyncGroups`. A version token drops any batch that a newer
// query has already superseded, so fast typing never flashes stale results.
watch(
  [effectiveQuery, currentMode],
  ([query, mode]) => {
    if (!isAsyncMode.value) {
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
        void runAsyncSearch(mode as PaletteMode, query.trim())
          .then((results) => {
            if (asyncSearchVersion !== version) return
            asyncGroups.value = results
            asyncLoading.value = false
          })
          .catch(() => {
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
