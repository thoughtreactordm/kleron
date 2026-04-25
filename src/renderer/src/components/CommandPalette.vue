<template>
  <UModal
    :open="modelValue"
    @update:open="$emit('update:modelValue', $event)"
  >
    <template #content>
      <div
        class="relative"
        @keydown="onKeydown"
      >
        <UBadge
          v-if="isCommandMode"
          color="primary"
          variant="subtle"
          size="md"
          class="absolute left-9 top-3 z-10 pointer-events-none"
        >
          &gt;
        </UBadge>
        <UBadge
          v-if="isTerminalMode"
          color="warning"
          variant="subtle"
          size="md"
          class="absolute left-9 top-3 z-10 pointer-events-none"
        >
          !
        </UBadge>
        <UCommandPalette
          v-model:search-term="searchTerm"
          :groups="groups"
          :placeholder="placeholder"
          :loading="isLoadingFiles"
          :ui="paletteUi"
          @update:model-value="onSelect"
        >
          <template #empty>
            <div class="flex flex-col items-center justify-center py-6 gap-2 text-muted">
              <UIcon
                :name="isTerminalMode ? 'i-lucide-terminal' : 'i-lucide-search'"
                class="size-6"
              />
              <span class="text-sm">{{ emptyLabel }}</span>
              <span
                v-if="isTerminalMode && searchTerm.trim()"
                class="text-xs text-dimmed"
                >Press Enter to run</span
              >
            </div>
          </template>
        </UCommandPalette>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useCommandRegistry } from '../composables/useCommandRegistry'
import { useFileOpen } from '../composables/useFileOpen'
import { useAppStore } from '../stores/app'
import { useCodeStore } from '../stores/code'
import { useTerminalStore } from '../stores/terminal'
import { useLayoutStore } from '../stores/layout'
import { join } from 'path-browserify'
import { CATEGORY_ORDER, type CommandCategory } from '@shared/commands'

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

type PaletteMode = 'file' | 'command' | 'terminal'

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
const { openFile } = useFileOpen()
const store = useAppStore()
const codeStore = useCodeStore()
const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()

const searchTerm = ref('')
const isCommandMode = ref(false)
const isTerminalMode = ref(false)
const isLoadingFiles = ref(false)
const allFiles = ref<string[]>([])
const editorActions = ref<{ id: string; label: string; run: () => void }[]>([])

// ── Mode resolution ────────────────────────────────────────────────────────

const currentMode = computed<PaletteMode>(() => {
  if (isTerminalMode.value) return 'terminal'
  return isCommandMode.value ? 'command' : 'file'
})

const effectiveQuery = computed(() => searchTerm.value)

const placeholder = computed(() => {
  if (currentMode.value === 'terminal') return 'Run in terminal…'
  return currentMode.value === 'command' ? 'Search commands…' : 'Search files…'
})

const emptyLabel = computed(() => {
  if (currentMode.value === 'terminal') return 'Type a command to run'
  return currentMode.value === 'command' ? 'No commands match' : 'No files found'
})

const paletteUi = computed(() => ({
  input: isCommandMode.value || isTerminalMode.value ? '[&>input]:pl-16' : ''
}))

// ── Mode switching ─────────────────────────────────────────────────────────

watch(searchTerm, (val) => {
  if (!isCommandMode.value && !isTerminalMode.value && val.startsWith('>')) {
    isCommandMode.value = true
    searchTerm.value = val.replace(/^>\s*/, '')
  }
  if (!isTerminalMode.value && val.startsWith('!')) {
    isTerminalMode.value = true
    isCommandMode.value = false
    searchTerm.value = val.replace(/^!\s*/, '')
  }
})

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Backspace' && searchTerm.value === '') {
    if (isTerminalMode.value) {
      isTerminalMode.value = false
    } else if (isCommandMode.value) {
      isCommandMode.value = false
    }
  }
  if (e.key === 'Enter' && isTerminalMode.value && searchTerm.value.trim()) {
    e.preventDefault()
    e.stopPropagation()
    runTerminalCommand(searchTerm.value.trim())
  }
}

// ── Watch mode prop changes ────────────────────────────────────────────────

watch(
  () => props.mode,
  (newMode) => {
    isCommandMode.value = newMode === 'command'
    isTerminalMode.value = newMode === 'terminal'
    searchTerm.value = ''
  },
  { immediate: false }
)

// ── Watch open state ───────────────────────────────────────────────────────

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) {
      editorActions.value = []
      return
    }
    isCommandMode.value = props.mode === 'command'
    isTerminalMode.value = props.mode === 'terminal'
    searchTerm.value = ''

    // Snapshot Monaco actions before focus shifts to the palette input
    if (codeStore.activeTabKind === 'editor') {
      const editor = codeStore.getActiveEditorInstance()
      if (editor) {
        editorActions.value = editor
          .getSupportedActions()
          .filter((a) => !a.id.startsWith('allurbase.'))
          .map((a) => ({
            id: a.id,
            label: a.label,
            run: () => {
              editor.focus()
              void a.run()
            }
          }))
      } else {
        editorActions.value = []
      }
    } else {
      editorActions.value = []
    }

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

  terminalStore.openTab({ cwd: projectPath, command })

  if (!store.isTerminalPanelOpen) {
    store.toggleTerminalPanel()
  }
  layoutStore.focusPanel('terminal')

  emit('update:modelValue', false)
}

// ── Groups ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const groups = computed((): any[] => {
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

  if (currentMode.value === 'command') {
    const query = effectiveQuery.value.toLowerCase()

    const scored = commands.value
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
        const cmdMap = new Map(commands.value.map((c) => [c.id, c]))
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
              kbds: cmd.shortcut ? [cmd.shortcut] : undefined,
              onSelect: () => {
                pushRecent(projectPath, 'command', cmd.id)
                cmd.action()
                emit('update:modelValue', false)
              }
            }))
          })
        }
      }
    }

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
          kbds: cmd.shortcut ? [cmd.shortcut] : undefined,
          onSelect: () => {
            pushRecent(projectPath, 'command', cmd.id)
            cmd.action()
            emit('update:modelValue', false)
          }
        }))
      })
    }

    if (editorActions.value.length > 0) {
      const filteredEditor = editorActions.value
        .map((a) => ({ action: a, score: fuzzyScore(query, a.label) }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score)
      if (filteredEditor.length > 0) {
        result.push({
          id: 'editor-actions',
          label: 'Editor Actions',
          ignoreFilter: true,
          items: filteredEditor.map(({ action: a }) => ({
            id: a.id,
            label: a.label,
            icon: 'i-lucide-code-2',
            onSelect: () => {
              a.run()
              emit('update:modelValue', false)
            }
          }))
        })
      }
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

// ── Selection handling ─────────────────────────────────────────────────────

async function openFileResult(relPath: string): Promise<void> {
  emit('update:modelValue', false)
  const projectPath = store.currentProject?.path
  if (!projectPath) return

  pushRecent(projectPath, 'file', relPath)
  const absolutePath = join(projectPath, relPath)
  try {
    await openFile(absolutePath)
  } catch {
    // file unreadable — ignore
  }
}

function onSelect(): void {
  // Items handle their own onSelect; this is a fallback
}
</script>
