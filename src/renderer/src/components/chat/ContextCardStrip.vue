<template>
  <div
    class="transition-all duration-200"
    :class="{
      'ring-2 ring-primary/50 bg-primary/5 rounded-md': isDragOver
    }"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <!-- Empty state: subtle drop zone hint (no cards, not dragging) -->
    <div
      v-if="store.cardCount === 0 && !isDragOver"
      class="mx-1 mb-2 flex h-6 items-center justify-center rounded border border-dashed border-default/30"
    >
      <span class="text-[10px] text-muted/40 select-none"
        >Drop items or files here to add context</span
      >
    </div>

    <!-- Active drag feedback (no cards yet, dragging over) -->
    <div
      v-else-if="store.cardCount === 0 && isDragOver"
      class="mx-1 mb-2 flex h-8 items-center justify-center gap-1.5 rounded"
    >
      <UIcon
        name="i-lucide-paperclip"
        class="size-3.5 text-primary"
      />
      <span class="text-xs font-medium text-primary select-none">Drop to pin</span>
    </div>

    <!-- Existing card strip content -->
    <div
      v-else
      class="flex items-center gap-2 px-1 pb-2"
    >
      <!-- Card count badge -->
      <UBadge
        :label="String(store.cardCount)"
        size="xs"
        color="primary"
        variant="subtle"
        icon="i-lucide-paperclip"
        class="shrink-0"
      />

      <!-- Scrollable chip row -->
      <div class="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-thin">
        <ContextCardChip
          v-for="card in store.pinnedCards"
          :key="card.id"
          :card="card"
          @remove="store.remove"
        />
      </div>

      <!-- Clear all button -->
      <UButton
        v-if="store.cardCount > 1"
        icon="i-lucide-x"
        variant="ghost"
        color="neutral"
        size="2xs"
        aria-label="Clear all context cards"
        class="shrink-0"
        @click="store.clearAll()"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import ContextCardChip from './ContextCardChip.vue'

const store = useContextCardsStore()
const toast = useToast()

// ── File drop config ──────────────────────────────────────────────────────

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'log',
  'json',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'js',
  'jsx',
  'ts',
  'tsx',
  'vue',
  'svelte',
  'py',
  'rb',
  'go',
  'rs',
  'java',
  'kt',
  'c',
  'cpp',
  'h',
  'hpp',
  'cs',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'bat',
  'cmd',
  'toml',
  'ini',
  'cfg',
  'env',
  'conf',
  'csv',
  'tsv',
  'sql',
  'graphql',
  'gql',
  'r',
  'jl',
  'lua',
  'php',
  'swift',
  'dart',
  'zig'
])

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'])

const DOCUMENT_EXTENSIONS = new Set(['pdf'])

const MAX_TEXT_BYTES = 512 * 1024
const MAX_BINARY_BYTES = 10 * 1024 * 1024

type FileCategory = 'text' | 'image' | 'document'

function classifyFile(name: string): FileCategory | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document'
  return null
}

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// ── Drag state ────────────────────────────────────────────────────────────

const dragEnterCount = ref(0)
const isDragOver = ref(false)

function resetDragState(): void {
  dragEnterCount.value = 0
  isDragOver.value = false
}

onMounted(() => document.addEventListener('dragend', resetDragState))
onUnmounted(() => document.removeEventListener('dragend', resetDragState))

function isValidDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false
  return dt.types.includes(CONTEXT_CARD_MIME) || dt.types.includes('Files')
}

function onDragEnter(e: DragEvent): void {
  if (!isValidDrag(e.dataTransfer)) return
  dragEnterCount.value++
  isDragOver.value = true
  e.preventDefault()
}

function onDragOver(e: DragEvent): void {
  if (!isValidDrag(e.dataTransfer)) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
}

function onDragLeave(): void {
  dragEnterCount.value--
  if (dragEnterCount.value <= 0) {
    dragEnterCount.value = 0
    isDragOver.value = false
  }
}

// ── Drop handling ─────────────────────────────────────────────────────────

async function handleFileDrop(files: FileList): Promise<void> {
  for (const file of Array.from(files)) {
    const filePath = (file as unknown as { path?: string }).path
    if (!filePath) continue

    const category = classifyFile(file.name)
    if (!category) {
      toast.add({
        title: `Unsupported file type: ${file.name}`,
        description: 'Supported: text, code, images, PDF, CSV',
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      continue
    }

    const limit = category === 'text' ? MAX_TEXT_BYTES : MAX_BINARY_BYTES
    if (file.size > limit) {
      toast.add({
        title: `File too large: ${file.name}`,
        description: `${humanSize(file.size)} exceeds ${humanSize(limit)} limit`,
        color: 'warning',
        icon: 'i-lucide-alert-triangle'
      })
      continue
    }

    let content: string
    let preview: string | undefined

    if (category === 'text') {
      try {
        content = await window.api.fsReadFile(filePath)
        preview = content.slice(0, 300)
      } catch {
        toast.add({
          title: `Failed to read: ${file.name}`,
          color: 'error',
          icon: 'i-lucide-alert-circle'
        })
        continue
      }
    } else {
      content = filePath
      preview = `${category === 'image' ? 'Image' : 'PDF'} · ${humanSize(file.size)}`
    }

    const card: ContextCard = {
      id: crypto.randomUUID(),
      type: 'file',
      title: file.name,
      summary: `${category} · ${humanSize(file.size)}`,
      content,
      preview,
      source: {
        panelId: 'file-drop',
        metadata: { filePath, fileSize: file.size, category }
      },
      pinned: true,
      createdAt: Date.now()
    }

    store.add(card)
  }
}

async function onDrop(e: DragEvent): Promise<void> {
  e.preventDefault()
  dragEnterCount.value = 0
  isDragOver.value = false

  const dt = e.dataTransfer
  if (!dt) return

  if (dt.files.length > 0) {
    await handleFileDrop(dt.files)
    return
  }

  const raw = dt.getData(CONTEXT_CARD_MIME)
  if (!raw) return

  try {
    const card = JSON.parse(raw) as ContextCard
    store.add(card)
  } catch {
    // Ignore malformed drop payloads
  }
}
</script>

<style scoped>
.scrollbar-thin {
  scrollbar-width: thin;
  scrollbar-color: var(--ui-border) transparent;
}

.scrollbar-thin::-webkit-scrollbar {
  height: 4px;
}

.scrollbar-thin::-webkit-scrollbar-track {
  background: transparent;
}

.scrollbar-thin::-webkit-scrollbar-thumb {
  background: var(--ui-border);
  border-radius: 2px;
}
</style>
