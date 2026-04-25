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
                name="i-lucide-search"
                class="size-6"
              />
              <span class="text-sm">{{ emptyLabel }}</span>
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

const props = defineProps<{
  modelValue: boolean
  mode: 'file' | 'command'
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const { commands } = useCommandRegistry()
const { openFile } = useFileOpen()
const store = useAppStore()
const codeStore = useCodeStore()

const searchTerm = ref('')
const isCommandMode = ref(false)
const isLoadingFiles = ref(false)
const allFiles = ref<string[]>([])
const editorActions = ref<{ id: string; label: string; run: () => void }[]>([])

// ── Mode resolution ────────────────────────────────────────────────────────

const currentMode = computed<'file' | 'command'>(() => {
  return isCommandMode.value ? 'command' : 'file'
})

const effectiveQuery = computed(() => searchTerm.value)

const placeholder = computed(() =>
  currentMode.value === 'command' ? 'Search commands…' : 'Search files…'
)

const emptyLabel = computed(() =>
  currentMode.value === 'command' ? 'No commands match' : 'No files found'
)

const paletteUi = computed(() => ({
  input: isCommandMode.value ? '[&>input]:pl-16' : ''
}))

// ── Mode switching ─────────────────────────────────────────────────────────

watch(searchTerm, (val) => {
  if (!isCommandMode.value && val.startsWith('>')) {
    isCommandMode.value = true
    searchTerm.value = val.replace(/^>\s*/, '')
  }
})

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Backspace' && isCommandMode.value && searchTerm.value === '') {
    isCommandMode.value = false
  }
}

// ── Watch mode prop changes ────────────────────────────────────────────────

watch(
  () => props.mode,
  (newMode) => {
    isCommandMode.value = newMode === 'command'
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

// ── Groups ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const groups = computed((): any[] => {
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

    const result: { id: string; label: string; ignoreFilter: boolean; items: unknown[] }[] = []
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
  const query = effectiveQuery.value.toLowerCase()
  const filtered = query
    ? allFiles.value.filter((f) => f.toLowerCase().includes(query))
    : allFiles.value.slice(0, 50) // show first 50 when no query
  return [
    {
      id: 'files',
      label: 'Files',
      items: filtered.map((relPath) => {
        const filename = relPath.split('/').pop() ?? relPath
        return {
          id: relPath,
          label: filename,
          suffix: relPath,
          onSelect: () => openFileResult(relPath)
        }
      })
    }
  ]
})

// ── Selection handling ─────────────────────────────────────────────────────

async function openFileResult(relPath: string): Promise<void> {
  emit('update:modelValue', false)
  const projectPath = store.currentProject?.path
  if (!projectPath) return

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
