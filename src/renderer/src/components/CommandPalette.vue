<template>
  <UModal :open="modelValue" @update:open="$emit('update:modelValue', $event)">
    <template #content>
      <UCommandPalette
        v-model:search-term="searchTerm"
        :groups="groups"
        :placeholder="placeholder"
        :loading="isLoadingFiles"
        @update:model-value="onSelect"
      >
        <template #empty>
          <div class="flex flex-col items-center justify-center py-6 gap-2 text-muted">
            <UIcon name="i-lucide-search" class="size-6" />
            <span class="text-sm">{{ emptyLabel }}</span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useCommandRegistry } from '../composables/useCommandRegistry'
import { useCodeStore } from '../stores/code'
import { useSpecStore } from '../stores/spec'
import { useAppStore } from '../stores/app'
import { languageFromExt } from '../utils/languageFromExt'
import { join } from 'path-browserify'

const props = defineProps<{
  modelValue: boolean
  mode: 'file' | 'command'
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const router = useRouter()
const { commands } = useCommandRegistry()
const codeStore = useCodeStore()
const specStore = useSpecStore()
const store = useAppStore()

const searchTerm = ref('')
const isLoadingFiles = ref(false)
const allFiles = ref<string[]>([])

// ── Mode resolution ────────────────────────────────────────────────────────

const currentMode = computed<'file' | 'command'>(() => {
  return searchTerm.value.startsWith('>') ? 'command' : 'file'
})

const effectiveQuery = computed(() => {
  if (currentMode.value === 'command') {
    return searchTerm.value.replace(/^>\s*/, '')
  }
  return searchTerm.value
})

const placeholder = computed(() =>
  currentMode.value === 'command' ? 'Search commands…' : 'Search files…'
)

const emptyLabel = computed(() =>
  currentMode.value === 'command' ? 'No commands match' : 'No files found'
)

// ── Watch mode prop changes ────────────────────────────────────────────────

watch(
  () => props.mode,
  (newMode) => {
    searchTerm.value = newMode === 'command' ? '> ' : ''
  },
  { immediate: false }
)

// ── Watch open state ───────────────────────────────────────────────────────

watch(
  () => props.modelValue,
  async (open) => {
    if (!open) return
    // Set initial mode from prop
    searchTerm.value = props.mode === 'command' ? '> ' : ''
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
    const filtered = commands.value.filter(
      (cmd) =>
        !query ||
        cmd.label.toLowerCase().includes(query) ||
        cmd.category.toLowerCase().includes(query)
    )
    return [
      {
        id: 'commands',
        label: 'Commands',
        ignoreFilter: true,
        items: filtered.map((cmd) => ({
          id: cmd.id,
          label: cmd.label,
          icon: cmd.icon,
          kbds: cmd.shortcut ? [cmd.shortcut] : undefined,
          onSelect: () => {
            cmd.action()
            emit('update:modelValue', false)
          }
        }))
      }
    ]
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
  const ext = relPath.split('.').pop()?.toLowerCase() ?? ''

  if (ext === 'md' || ext === 'spec') {
    // Open in Spec view
    try {
      const content = await window.api.fsReadFile(absolutePath)
      const filename = relPath.split('/').pop() ?? relPath
      specStore.openTab({
        id: crypto.randomUUID(),
        filename,
        filepath: absolutePath,
        title: filename.replace(/\.(md|spec)$/, ''),
        isDirty: false,
        content
      })
      router.push('/')
    } catch {
      // If file unreadable, just navigate
      router.push('/')
    }
  } else {
    // Open in Code view
    try {
      const content = await window.api.fsReadFile(absolutePath)
      const language = languageFromExt(absolutePath)
      codeStore.openFile(absolutePath, content, language)
      router.push('/code')
    } catch {
      router.push('/code')
    }
  }
}

function onSelect(): void {
  // Items handle their own onSelect; this is a fallback
}
</script>
