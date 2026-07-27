<template>
  <div v-if="isVisibleInInsights">
    <!-- File node -->
    <UContextMenu
      v-if="node.type === 'file'"
      :items="fileContextItems"
      class="w-full"
    >
      <button
        v-if="!isRenaming"
        draggable="true"
        class="flex items-center w-full px-2 py-0.5 text-sm hover:bg-elevated gap-1.5 text-left cursor-pointer"
        :class="[{ 'bg-elevated text-primary': isActive }]"
        :style="{ paddingLeft: `${8 + depth * 12}px` }"
        @click="handleClick"
        @dragstart="handleDragStart"
        @contextmenu.stop
      >
        <span
          class="size-3 shrink-0"
          aria-hidden="true"
        />
        <div
          v-if="isHighlighted"
          class="w-1 h-4 rounded-full bg-primary shrink-0"
        />
        <UIcon
          :name="nodeIcon"
          class="size-4 shrink-0 text-secondary"
        />
        <span
          class="truncate"
          :class="gitColorClass"
          >{{ node.name }}</span
        >
      </button>
      <div
        v-else
        class="flex items-center w-full px-2 py-0.5 text-sm gap-1.5"
        :style="{ paddingLeft: `${8 + depth * 12}px` }"
        @contextmenu.stop
      >
        <span
          class="size-3 shrink-0"
          aria-hidden="true"
        />
        <UIcon
          :name="nodeIcon"
          class="size-4 shrink-0 text-secondary"
        />
        <input
          ref="renameInputRef"
          v-model="renameValue"
          class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
          @keydown="handleRenameKeydown"
          @blur="commitRename"
        />
      </div>
    </UContextMenu>

    <!-- Directory node -->
    <UContextMenu
      v-else
      :items="dirContextItems"
      class="w-full"
    >
      <button
        v-if="!isRenaming"
        draggable="true"
        class="flex items-center w-full px-2 py-0.5 text-sm hover:bg-elevated gap-1.5 text-left cursor-pointer"
        :style="{ paddingLeft: `${8 + depth * 12}px` }"
        @click="handleClick"
        @dragstart="handleDragStart"
        @contextmenu.stop
      >
        <UIcon
          :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
          class="size-3 text-muted shrink-0"
        />
        <UIcon
          :name="nodeIcon"
          class="size-4 shrink-0 text-primary"
        />
        <span
          class="truncate"
          :class="gitColorClass"
          >{{ node.name }}</span
        >
      </button>
      <div
        v-else
        class="flex items-center w-full px-2 py-0.5 text-sm gap-1.5"
        :style="{ paddingLeft: `${8 + depth * 12}px` }"
        @contextmenu.stop
      >
        <UIcon
          :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
          class="size-3 text-muted shrink-0"
        />
        <UIcon
          :name="nodeIcon"
          class="size-4 shrink-0 text-primary"
        />
        <input
          ref="renameInputRef"
          v-model="renameValue"
          class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
          @keydown="handleRenameKeydown"
          @blur="commitRename"
        />
      </div>
    </UContextMenu>

    <template v-if="isOpen">
      <!-- Inline create input -->
      <div
        v-if="inlineCreateType"
        class="flex items-center gap-1.5 px-2 py-0.5 text-sm"
        :style="{ paddingLeft: `${8 + (depth + 1) * 12}px` }"
        @contextmenu.stop
      >
        <UIcon
          :name="inlineCreateType === 'file' ? 'i-lucide-file' : 'i-lucide-folder'"
          class="size-4 shrink-0 text-muted"
        />
        <input
          ref="createInputRef"
          v-model="inlineCreateName"
          class="flex-1 min-w-0 bg-transparent outline-none border-b border-primary/50 text-sm"
          placeholder="Name…"
          @keydown="handleCreateKeydown"
          @focusout="onCreateFocusOut"
        />
      </div>
      <FileTreeNode
        v-for="child in localChildren ?? []"
        :key="child.path"
        :node="child"
        :depth="depth + 1"
      />
    </template>
  </div>

  <!-- Delete confirm modal -->
  <UModal
    v-model:open="deleteModalOpen"
    :title="node.type === 'directory' ? 'Delete folder' : 'Delete file'"
  >
    <template #body>
      <p class="text-sm text-muted">
        Are you sure you want to delete <strong>{{ node.name }}</strong
        >? This action cannot be undone.
      </p>
      <div class="mt-4">
        <UCheckbox
          v-model="dontAskAgain"
          label="Don't ask again"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="deleteModalOpen = false"
        />
        <UButton
          label="Delete"
          variant="solid"
          color="error"
          @click="confirmDelete"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue'
import type { Ref, ComputedRef } from 'vue'
import type { InsightView } from '../stores/insights'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useArtifactPanel } from '@renderer/composables/useArtifactPanel'
import { parseArtifactPath } from '@shared/artifacts'
import { useAppStore } from '@renderer/stores/app'
import { useGitStore } from '@renderer/stores/git'
import type { FileNode } from '@renderer/types'
import type { ContextMenuItem } from '@nuxt/ui'
import { useSettingsStore } from '@renderer/stores/settings'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import type { ContextCard } from '@shared/contextCards'

const props = defineProps<{ node: FileNode; depth: number }>()
const { readDirectory } = useFileSystem()
const { openFile } = useFileOpen()
const { openArtifact } = useArtifactPanel()
const appStore = useAppStore()
const gitStore = useGitStore()
const toast = useToast()
const settingsStore = useSettingsStore()
const contextCardsStore = useContextCardsStore()
const skipDeleteConfirm = computed(() => settingsStore.get('general.skipDeleteConfirm'))

const expandedPaths = inject<Ref<Set<string>>>('expandedPaths', ref(new Set()))
const isOpen = ref(expandedPaths.value.has(props.node.path))
const localChildren = ref<FileNode[] | undefined>(props.node.children)
const deleteModalOpen = ref(false)

if (isOpen.value && props.node.type === 'directory' && localChildren.value === undefined) {
  readDirectory(props.node.path).then((children) => {
    localChildren.value = children
  })
}
const dontAskAgain = ref(false)

// --- Rename state ---
const isRenaming = ref(false)
const renameValue = ref('')
const renameInputRef = ref<HTMLInputElement | null>(null)
let renameCancelled = false

// --- Inline create state (directories only) ---
const inlineCreateType = ref<'file' | 'folder' | null>(null)
const inlineCreateName = ref('')
const createInputRef = ref<HTMLInputElement | null>(null)
let createCancelled = false

const gitColorClass = computed<string>(() => {
  const projectRoot = appStore.currentProject?.path
  if (!projectRoot) return ''
  const status =
    props.node.type === 'file'
      ? gitStore.getFileStatus(props.node.path, projectRoot)
      : gitStore.getDirStatus(props.node.path, projectRoot)
  if (!status) return ''
  if (status === 'new' || status === 'staged') return 'text-info'
  if (status === 'modified') return 'text-warning'
  if (status === 'staged_modified') return 'text-success'
  if (status === 'untracked') return 'text-success'
  if (status === 'ignored') return 'opacity-45'
  return ''
})

const refreshDir = inject<Ref<string | null>>('refreshDir', ref(null))
const activeFilePath = inject<Ref<string | null>>('activeFilePath', ref(null))
const onFileClick = inject<(node: FileNode, preview: boolean) => void>('onFileClick', () => {})
const insightsView = inject<ComputedRef<InsightView | null>>(
  'insightsView',
  computed(() => null)
)

const isActive = computed(
  () => props.node.type === 'file' && props.node.path === activeFilePath.value
)

const isVisibleInInsights = computed(() => {
  const view = insightsView.value
  if (!view) return true // No active view — show everything
  const normalized = props.node.path.replace(/\\/g, '/')
  if (props.node.type === 'file') {
    return view.showOnly.some((p) => normalized.endsWith('/' + p) || normalized === p)
  }
  // Directory: visible if any showOnly entry has this dir as an ancestor path segment
  return view.showOnly.some((p) => {
    const parts = normalized.split('/')
    const dirName = parts[parts.length - 1]
    return (
      p.split('/').includes(dirName) ||
      p.startsWith(normalized.split('/').slice(-2).join('/') + '/')
    )
  })
})

const isHighlighted = computed(() => {
  const view = insightsView.value
  if (!view || props.node.type !== 'file') return false
  const normalized = props.node.path.replace(/\\/g, '/')
  return view.highlight.some((p) => normalized.endsWith('/' + p) || normalized === p)
})

watch(
  insightsView,
  async (view) => {
    if (props.node.type !== 'directory') return
    if (view && isVisibleInInsights.value) {
      if (localChildren.value === undefined) {
        localChildren.value = await readDirectory(props.node.path)
      }
      isOpen.value = true
    } else if (!view) {
      isOpen.value = false
    }
  },
  { immediate: true }
)

watch(isOpen, (open) => {
  if (open) {
    expandedPaths.value.add(props.node.path)
  } else {
    expandedPaths.value.delete(props.node.path)
  }
})

watch(refreshDir, (dir) => {
  if (dir && props.node.type === 'directory' && isOpen.value && dir === props.node.path) {
    readDirectory(props.node.path).then((incoming) => {
      const existingMap = new Map((localChildren.value ?? []).map((n) => [n.path, n]))
      localChildren.value = incoming.map((n) => existingMap.get(n.path) ?? n)
    })
  }
})

// -- File-extension → devicon-plain mapping (monotone icons) ---------------
const extIconMap: Record<string, string> = {
  // Languages
  ts: 'devicon-plain:typescript',
  tsx: 'devicon-plain:typescript',
  js: 'devicon-plain:javascript',
  jsx: 'devicon-plain:javascript',
  vue: 'devicon-plain:vuejs',
  py: 'devicon-plain:python',
  rs: 'devicon-plain:rust',
  go: 'devicon-plain:go',
  java: 'devicon-plain:java',
  c: 'devicon-plain:c',
  cpp: 'devicon-plain:cplusplus',
  h: 'devicon-plain:c',
  cs: 'devicon-plain:csharp',
  rb: 'devicon-plain:ruby',
  php: 'devicon-plain:php',
  swift: 'devicon-plain:swift',
  kt: 'devicon-plain:kotlin',
  dart: 'devicon-plain:dart',
  lua: 'devicon-plain:lua',
  scala: 'devicon-plain:scala',
  hs: 'devicon-plain:haskell',
  ex: 'devicon-plain:elixir',
  exs: 'devicon-plain:elixir',
  r: 'devicon-plain:r',
  pl: 'devicon-plain:perl',
  sh: 'devicon-plain:bash',
  bash: 'devicon-plain:bash',
  ps1: 'devicon-plain:powershell',

  // Markup & style
  html: 'devicon-plain:html5',
  htm: 'devicon-plain:html5',
  css: 'devicon-plain:css3',
  xml: 'devicon-plain:xml',

  // Data & config
  json: 'devicon-plain:json',
  yaml: 'devicon-plain:yaml',
  yml: 'devicon-plain:yaml',
  md: 'i-lucide-file-text',
  mdx: 'i-lucide-file-text',

  // Tooling
  astro: 'devicon-plain:astro'
}

// -- Filename → icon mapping (config files without meaningful extensions) ----
const nameIconMap: Record<string, string> = {
  dockerfile: 'devicon-plain:docker',
  'docker-compose.yml': 'devicon-plain:docker',
  'docker-compose.yaml': 'devicon-plain:docker',
  '.gitignore': 'devicon-plain:git',
  '.gitattributes': 'devicon-plain:git',
  '.eslintrc': 'devicon-plain:eslint',
  '.eslintrc.js': 'devicon-plain:eslint',
  '.eslintrc.cjs': 'devicon-plain:eslint',
  'eslint.config.js': 'devicon-plain:eslint',
  'eslint.config.mjs': 'devicon-plain:eslint',
  'eslint.config.ts': 'devicon-plain:eslint',
  'webpack.config.js': 'devicon-plain:webpack',
  'package.json': 'devicon-plain:npm',
  'package-lock.json': 'devicon-plain:npm',
  '.npmrc': 'devicon-plain:npm',
  'pnpm-lock.yaml': 'devicon-plain:pnpm',
  'vitest.config.ts': 'devicon-plain:vitest',
  'vitest.config.js': 'devicon-plain:vitest'
}

// -- Directory name → icon mapping ---
const dirIconMap: Record<string, string> = {
  node_modules: 'devicon-plain:nodejs',
  '.git': 'devicon-plain:git',
  '.gitlab': 'devicon-plain:gitlab'
}

const nodeIcon = computed(() => {
  if (props.node.type === 'directory') {
    return dirIconMap[props.node.name] ?? 'i-lucide-folder'
  }
  const name = props.node.name.toLowerCase()
  if (nameIconMap[name]) return nameIconMap[name]
  const ext = props.node.ext
  if (ext && extIconMap[ext]) return extIconMap[ext]
  return 'i-lucide-file'
})

function dirOf(p: string): string {
  const idx = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  return idx > 0 ? p.slice(0, idx) : p
}

function sepOf(p: string): string {
  return p.includes('\\') ? '\\' : '/'
}

// -------------------------------------------------------------------------
// Drag source
// -------------------------------------------------------------------------

function handleDragStart(e: DragEvent): void {
  if (!e.dataTransfer) return

  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'file',
    title: props.node.name,
    summary: props.node.path,
    content: props.node.path,
    preview: undefined,
    source: {
      panelId: 'file-explorer',
      metadata: { filePath: props.node.path, type: props.node.type }
    },
    pinned: true,
    createdAt: Date.now()
  }

  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  e.dataTransfer.setData('text/plain', props.node.path)

  const dragEl = document.createElement('div')
  dragEl.textContent = props.node.name
  dragEl.style.cssText =
    'position:fixed;top:-200px;left:-200px;padding:4px 8px;border-radius:4px;' +
    'background:#1e1e2e;color:#cdd6f4;font:12px/1.5 monospace;white-space:nowrap;pointer-events:none;'
  document.body.appendChild(dragEl)
  e.dataTransfer.setDragImage(dragEl, 0, 0)
  requestAnimationFrame(() => document.body.removeChild(dragEl))
}

// -------------------------------------------------------------------------
// Click handling
// -------------------------------------------------------------------------

let clickTimer: ReturnType<typeof setTimeout> | null = null

async function handleClick(): Promise<void> {
  if (props.node.type === 'directory') {
    // Don't toggle while an inline create input is active — the context menu
    // close may re-fire a click on the trigger and would immediately collapse it.
    if (inlineCreateType.value) return
    if (!isOpen.value && localChildren.value === undefined) {
      localChildren.value = await readDirectory(props.node.path)
    }
    isOpen.value = !isOpen.value
    return
  }

  if (clickTimer !== null) {
    clearTimeout(clickTimer)
    clickTimer = null
    onFileClick(props.node, false) // double-click → pinned
    return
  }
  clickTimer = setTimeout(() => {
    clickTimer = null
    onFileClick(props.node, true) // single-click → preview
  }, 200)
}

onUnmounted(() => {
  if (clickTimer !== null) {
    clearTimeout(clickTimer)
    clickTimer = null
  }
})

// -------------------------------------------------------------------------
// Rename
// -------------------------------------------------------------------------

function startRename(): void {
  isRenaming.value = true
  renameValue.value = props.node.name
  renameCancelled = false
  setTimeout(() => {
    renameInputRef.value?.focus()
    renameInputRef.value?.select()
  }, 50)
}

function handleRenameKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    renameInputRef.value?.blur()
  } else if (e.key === 'Escape') {
    e.stopPropagation()
    renameCancelled = true
    isRenaming.value = false
  }
}

async function commitRename(): Promise<void> {
  if (renameCancelled) return
  const newName = renameValue.value.trim()
  isRenaming.value = false
  if (!newName || newName === props.node.name) return

  const parent = dirOf(props.node.path)
  const newPath = `${parent}${sepOf(props.node.path)}${newName}`

  try {
    await window.api.fsRename(props.node.path, newPath)
    refreshDir.value = parent
  } catch (e) {
    toast.add({
      title: 'Rename failed',
      description: String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

// -------------------------------------------------------------------------
// Inline create (directories only)
// -------------------------------------------------------------------------

async function startCreate(type: 'file' | 'folder'): Promise<void> {
  // Set type before any await so the handleClick guard works even while
  // children are loading asynchronously.
  inlineCreateType.value = type
  createCancelled = false
  if (localChildren.value === undefined) {
    localChildren.value = await readDirectory(props.node.path)
  }
  isOpen.value = true
  inlineCreateName.value = ''
  setTimeout(() => createInputRef.value?.focus(), 50)
}

function onCreateFocusOut(): void {
  if (inlineCreateType.value && !createCancelled) {
    requestAnimationFrame(() => {
      if (inlineCreateType.value && !createCancelled) {
        createInputRef.value?.focus()
      }
    })
  }
}

function handleCreateKeydown(e: KeyboardEvent): void {
  if (e.key === 'Enter') {
    e.preventDefault()
    commitCreate()
  } else if (e.key === 'Escape') {
    e.stopPropagation()
    createCancelled = true
    inlineCreateType.value = null
    inlineCreateName.value = ''
  }
}

async function commitCreate(): Promise<void> {
  if (createCancelled) return
  const name = inlineCreateName.value.trim()
  const type = inlineCreateType.value
  // Don't dismiss on blur when no name was entered — spurious blurs from the
  // context menu close would otherwise kill the input before the user can type.
  // Press Escape to cancel an empty create.
  if (!name || !type) return
  inlineCreateType.value = null
  inlineCreateName.value = ''

  try {
    if (type === 'file') {
      const newPath = await window.api.fsCreateFile(props.node.path, name)
      refreshDir.value = props.node.path
      await openFile(newPath)
    } else {
      await window.api.fsCreateDir(props.node.path, name)
      refreshDir.value = props.node.path
    }
  } catch (e) {
    toast.add({
      title: `Create ${type} failed`,
      description: String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

// -------------------------------------------------------------------------
// Duplicate
// -------------------------------------------------------------------------

async function duplicateFile(): Promise<void> {
  try {
    await window.api.fsDuplicate(props.node.path)
    refreshDir.value = dirOf(props.node.path)
  } catch (e) {
    toast.add({
      title: 'Duplicate failed',
      description: String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

// -------------------------------------------------------------------------
// Open actions (context menu)
// -------------------------------------------------------------------------

async function openInExternalEditor(): Promise<void> {
  await window.api.editorOpenExternal(props.node.path)
}

/**
 * Artifact affordances (WS14-10). An artifact is a directory of opaque `vN`
 * files, so clicking one is ambiguous by default: the directory only expands,
 * and the version files are agent-authored markup nobody wants raw. These two
 * entries make both intents explicit — render it, or read the source.
 */
const artifactRef = computed(() => parseArtifactPath(props.node.path))

const artifactContextItems = computed<ContextMenuItem[]>(() => {
  const target = artifactRef.value
  if (!target) return []

  const items: ContextMenuItem[] = [
    {
      label: target.version === null ? 'Open Artifact' : `Open Artifact (v${target.version})`,
      icon: 'i-lucide-shapes',
      onSelect: () => void openArtifact(target)
    }
  ]

  if (props.node.type === 'file') {
    items.push({
      label: 'Open Source in Editor',
      icon: 'i-lucide-file-code',
      onSelect: () => void openFile(props.node.path, { preview: false, raw: true })
    })
  }

  return items
})

// -------------------------------------------------------------------------
// Pin to Chat
// -------------------------------------------------------------------------

function pinToChat(): void {
  const card: ContextCard = {
    id: crypto.randomUUID(),
    type: 'file',
    title: props.node.name,
    summary: props.node.path,
    content: props.node.path,
    source: {
      panelId: 'file-explorer',
      metadata: { filePath: props.node.path, type: props.node.type }
    },
    pinned: true,
    createdAt: Date.now()
  }
  contextCardsStore.add(card)
}

// -------------------------------------------------------------------------
// Context menu items
// -------------------------------------------------------------------------

const fileContextItems = computed<ContextMenuItem[][]>(() => [
  ...(artifactContextItems.value.length > 0 ? [artifactContextItems.value] : []),
  [
    {
      label: 'Pin to Chat',
      icon: 'i-lucide-pin',
      onSelect: pinToChat
    }
  ],
  [
    {
      label: 'Open in External Editor',
      icon: 'i-lucide-external-link',
      onSelect: openInExternalEditor
    }
  ],
  [
    {
      label: 'Rename',
      icon: 'i-lucide-pencil',
      onSelect: startRename
    },
    {
      label: 'Duplicate',
      icon: 'i-lucide-copy',
      onSelect: duplicateFile
    }
  ],
  [
    {
      label: 'Delete File',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => {
        if (skipDeleteConfirm.value) {
          deleteFile()
        } else {
          dontAskAgain.value = false
          deleteModalOpen.value = true
        }
      }
    }
  ]
])

const dirContextItems = computed<ContextMenuItem[][]>(() => [
  ...(artifactContextItems.value.length > 0 ? [artifactContextItems.value] : []),
  [
    {
      label: 'Pin to Chat',
      icon: 'i-lucide-pin',
      onSelect: pinToChat
    }
  ],
  [
    {
      label: 'New File',
      icon: 'i-lucide-file-plus',
      onSelect: () => startCreate('file')
    },
    {
      label: 'New Folder',
      icon: 'i-lucide-folder-plus',
      onSelect: () => startCreate('folder')
    }
  ],
  [
    {
      label: 'Rename',
      icon: 'i-lucide-pencil',
      onSelect: startRename
    }
  ],
  [
    {
      label: 'Delete Folder',
      icon: 'i-lucide-trash-2',
      color: 'error' as const,
      onSelect: () => {
        if (skipDeleteConfirm.value) {
          deleteDir()
        } else {
          dontAskAgain.value = false
          deleteModalOpen.value = true
        }
      }
    }
  ]
])

// -------------------------------------------------------------------------
// Delete
// -------------------------------------------------------------------------

async function deleteFile(): Promise<void> {
  try {
    await window.api.fsDeleteFile(props.node.path)
  } catch (e) {
    toast.add({
      title: 'Delete failed',
      description: String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function deleteDir(): Promise<void> {
  try {
    await window.api.fsDeleteDir(props.node.path)
  } catch (e) {
    toast.add({
      title: 'Delete failed',
      description: String(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function confirmDelete(): Promise<void> {
  deleteModalOpen.value = false
  if (dontAskAgain.value) {
    await settingsStore.set('general.skipDeleteConfirm', true)
  }
  if (props.node.type === 'directory') {
    await deleteDir()
  } else {
    await deleteFile()
  }
}
</script>
