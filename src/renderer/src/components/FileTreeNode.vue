<template>
  <div>
    <UContextMenu v-if="node.type === 'file'" :items="contextItems" class="w-full">
      <button
        class="flex items-center w-full px-2 py-0.5 text-sm hover:bg-elevated gap-1.5 text-left cursor-pointer"
        :class="{ 'bg-elevated text-primary': isActive }"
        :style="{ paddingLeft: `${8 + depth * 12}px` }"
        @click="handleClick"
      >
        <span class="size-3 shrink-0" aria-hidden="true" />
        <UIcon :name="nodeIcon" class="size-4 shrink-0" />
        <span class="truncate">{{ node.name }}</span>
      </button>
    </UContextMenu>

    <button
      v-else
      class="flex items-center w-full px-2 py-0.5 text-sm hover:bg-elevated gap-1.5 text-left cursor-pointer"
      :style="{ paddingLeft: `${8 + depth * 12}px` }"
      @click="handleClick"
    >
      <UIcon
        :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        class="size-3 text-muted shrink-0"
      />
      <UIcon :name="nodeIcon" class="size-4 shrink-0" />
      <span class="truncate">{{ node.name }}</span>
    </button>

    <template v-if="isOpen && localChildren">
      <FileTreeNode
        v-for="child in localChildren"
        :key="child.path"
        :node="child"
        :depth="depth + 1"
      />
    </template>
  </div>

  <!-- Delete confirm modal -->
  <UModal v-model:open="deleteModalOpen" title="Delete file">
    <template #body>
      <p class="text-sm text-muted">
        Are you sure you want to delete <strong>{{ node.name }}</strong
        >? This action cannot be undone.
      </p>
      <div class="mt-4">
        <UCheckbox v-model="dontAskAgain" label="Don't ask again" />
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton label="Cancel" variant="ghost" color="neutral" @click="deleteModalOpen = false" />
        <UButton label="Delete" variant="solid" color="error" @click="confirmDelete" />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue'
import type { Ref } from 'vue'
import { useRouter } from 'vue-router'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import { useCodeStore } from '@renderer/stores/code'
import { useReviewStore } from '@renderer/stores/reviewStore'
import { languageFromExt } from '@renderer/utils/languageFromExt'
import type { FileNode } from '@renderer/types'
import type { ContextMenuItem } from '@nuxt/ui'
import { useSettings } from '@renderer/composables/useSettings'

const props = defineProps<{ node: FileNode; depth: number }>()
const { readDirectory } = useFileSystem()
const router = useRouter()
const codeStore = useCodeStore()
const reviewStore = useReviewStore()
const toast = useToast()
const { skipDeleteConfirm, load: loadSettings, setSkipDeleteConfirm } = useSettings()

const isOpen = ref(false)
const localChildren = ref<FileNode[] | undefined>(props.node.children)
const deleteModalOpen = ref(false)
const dontAskAgain = ref(false)

loadSettings()

const refreshDir = inject<Ref<string | null>>('refreshDir', ref(null))
const activeFilePath = inject<Ref<string | null>>('activeFilePath', ref(null))
const onFileClick = inject<(node: FileNode, preview: boolean) => void>('onFileClick', () => {})

const isActive = computed(
  () => props.node.type === 'file' && props.node.path === activeFilePath.value
)

watch(refreshDir, (dir) => {
  if (dir && props.node.type === 'directory' && isOpen.value && dir === props.node.path) {
    readDirectory(props.node.path).then((children) => {
      localChildren.value = children
    })
  }
})

const nodeIcon = computed(() => {
  if (props.node.type === 'directory') return 'i-lucide-folder'
  const ext = props.node.ext
  if (ext === 'vue') return 'i-lucide-component'
  if (ext === 'ts' || ext === 'js') return 'i-lucide-file-code'
  if (ext === 'json') return 'i-lucide-braces'
  if (ext === 'md') return 'i-lucide-file-text'
  return 'i-lucide-file'
})

let clickTimer: ReturnType<typeof setTimeout> | null = null

async function handleClick(): Promise<void> {
  if (props.node.type === 'directory') {
    if (!isOpen.value && localChildren.value === undefined) {
      localChildren.value = await readDirectory(props.node.path)
    }
    isOpen.value = !isOpen.value
    return
  }

  // Distinguish single vs double click via timer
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

async function openInCodeEditor(): Promise<void> {
  const content = await window.api.fsReadFile(props.node.path)
  const language = languageFromExt(props.node.path)
  codeStore.openFile(props.node.path, content, language)
  router.push('/code')
}

function openInReview(): void {
  const tab = reviewStore.findTabByPath(props.node.path)
  if (!tab) return
  reviewStore.setActive(tab.id)
  router.push('/review')
}

const hasReviewDiff = computed(() => reviewStore.hasDiff(props.node.path))

const contextItems = computed<ContextMenuItem[][]>(() => [
  [
    {
      label: 'Open in Code Editor',
      icon: 'i-lucide-code',
      onSelect: openInCodeEditor
    },
    {
      label: 'Open in Review Mode',
      icon: 'i-lucide-git-compare',
      disabled: !hasReviewDiff.value,
      onSelect: openInReview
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

async function confirmDelete(): Promise<void> {
  deleteModalOpen.value = false
  if (dontAskAgain.value) {
    await setSkipDeleteConfirm(true)
  }
  await deleteFile()
}
</script>
