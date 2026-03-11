<template>
  <div>
    <button
      class="flex items-center w-full px-2 py-0.5 text-sm hover:bg-elevated gap-1.5 text-left cursor-pointer"
      :class="{ 'bg-elevated text-primary': isActive }"
      :style="{ paddingLeft: `${8 + depth * 12}px` }"
      @click="handleClick"
    >
      <UIcon
        v-if="node.type === 'directory'"
        :name="isOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
        class="size-3 text-muted shrink-0"
      />
      <span v-else class="size-3 shrink-0" aria-hidden="true" />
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
</template>

<script setup lang="ts">
import { ref, computed, watch, inject } from 'vue'
import type { Ref } from 'vue'
import { useFileSystem } from '@renderer/composables/useFileSystem'
import type { FileNode } from '@renderer/types'

const props = defineProps<{ node: FileNode; depth: number }>()
const { readDirectory } = useFileSystem()
const isOpen = ref(false)
const localChildren = ref<FileNode[] | undefined>(props.node.children)

const refreshDir = inject<Ref<string | null>>('refreshDir', ref(null))
const activeFilePath = inject<Ref<string | null>>('activeFilePath', ref(null))
const onFileClick = inject<(node: FileNode) => void>('onFileClick', () => {})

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

async function handleClick(): Promise<void> {
  if (props.node.type === 'file') {
    onFileClick(props.node)
    return
  }
  if (!isOpen.value && localChildren.value === undefined) {
    localChildren.value = await readDirectory(props.node.path)
  }
  isOpen.value = !isOpen.value
}
</script>
