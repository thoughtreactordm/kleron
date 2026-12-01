<template>
  <PanelEmpty
    icon="i-lucide-image"
    :title="groups.length > 0 ? 'Pick up where you left off' : 'No media open'"
    :description="
      groups.length > 0
        ? 'Open recent media below, or drop a file in from the Explorer.'
        : 'Drop an image, audio, or video file here from the Explorer, or click one there.'
    "
  >
    <template
      v-if="groups.length > 0"
      #action
    >
      <div class="flex w-full max-w-md flex-col items-stretch gap-4">
        <div
          v-for="group in groups"
          :key="group.label"
          class="flex flex-col gap-1 text-left"
        >
          <p class="type-supporting text-dimmed px-2">{{ group.label }}</p>
          <UButton
            v-for="file in group.items"
            :key="file.path"
            color="neutral"
            variant="ghost"
            class="justify-between"
            @click="onOpen(file)"
          >
            <span class="flex min-w-0 items-center gap-2">
              <UIcon
                :name="fileIcon(file.path)"
                class="size-4 shrink-0 text-dimmed"
              />
              <span class="truncate">{{ basename(file.path) }}</span>
              <span
                v-if="dirname(file.relativePath)"
                class="type-supporting truncate text-dimmed"
              >
                {{ dirname(file.relativePath) }}
              </span>
            </span>
            <span
              v-if="file.modified !== undefined"
              class="type-supporting text-dimmed ml-2 shrink-0"
            >
              {{ timeAgo(file.modified) }}
            </span>
          </UButton>
        </div>
      </div>
    </template>
  </PanelEmpty>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { isMediaPath, openMediaIn, useMediaRecents } from '@renderer/composables/useMediaPanel'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import { fileIcon } from '@renderer/utils/fileIcon'
import { timeAgo } from '@renderer/utils/timeAgo'
import PanelEmpty from '../_shared/PanelEmpty.vue'

/** How many entries each section surfaces. */
const MAX_PER_GROUP = 5

const props = defineProps<{
  /** Media instance the click should fill — the panel showing this state. */
  instanceId: string
}>()

const appStore = useAppStore()
const recents = useMediaRecents()

interface RecentFile {
  /** Absolute path — the identity the media panel opens on. */
  path: string
  /** Path relative to the project root, for the dimmed directory label. */
  relativePath: string
  /** Epoch ms the file was last written; absent when we only know it was opened. */
  modified?: number
}

const projectRoot = computed(() => appStore.currentProject?.path ?? '')

/** Media files listed by the main process, newest-written first. */
const modifiedFiles = ref<RecentFile[]>([])

function toRelative(absolute: string): string {
  const root = projectRoot.value.replace(/[\\/]+$/, '')
  const norm = absolute.replace(/\\/g, '/')
  const normRoot = root.replace(/\\/g, '/')
  return normRoot && norm.startsWith(`${normRoot}/`) ? norm.slice(normRoot.length + 1) : norm
}

/** Recently *opened* — the media panels' own history, newest first. */
const opened = computed<RecentFile[]>(() =>
  recents.value.slice(0, MAX_PER_GROUP).map((path) => ({
    path,
    relativePath: toRelative(path)
  }))
)

/**
 * Recently *modified* on disk, minus anything already listed above — what an
 * agent just generated or exported is usually what's worth looking at.
 */
const modified = computed<RecentFile[]>(() => {
  const shown = new Set(opened.value.map((f) => f.path.replace(/\\/g, '/')))
  return modifiedFiles.value
    .filter((f) => !shown.has(f.path.replace(/\\/g, '/')))
    .slice(0, MAX_PER_GROUP)
})

const groups = computed(() =>
  [
    { label: 'Recently opened', items: opened.value },
    { label: 'Recently modified', items: modified.value }
  ].filter((g) => g.items.length > 0)
)

function basename(path: string): string {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? path
}

function dirname(relativePath: string): string {
  const idx = relativePath.lastIndexOf('/')
  return idx > 0 ? relativePath.slice(0, idx) : ''
}

async function loadModified(): Promise<void> {
  const root = projectRoot.value
  if (!root) {
    modifiedFiles.value = []
    return
  }
  try {
    const files = await window.api.fsRecentFiles(root)
    modifiedFiles.value = files
      .filter((f) => isMediaPath(f.path))
      .map((f) => ({
        path: resolveProjectFilePath(f.path, root),
        relativePath: f.path,
        modified: f.modified
      }))
  } catch (err) {
    console.warn('[media:empty-state] could not list recent files', err)
    modifiedFiles.value = []
  }
}

async function onOpen(file: RecentFile): Promise<void> {
  // Deleted, renamed, or moved out from under the list — openMediaIn forgets
  // it from recents; drop it from the disk listing too.
  const ok = await openMediaIn(props.instanceId, file.path, { forgetOnError: true })
  if (!ok) modifiedFiles.value = modifiedFiles.value.filter((f) => f.path !== file.path)
}

let unsubscribe: (() => void) | null = null
let refreshTimer: ReturnType<typeof setTimeout> | null = null

/** Trailing-edge debounce — `fs:changed` fires per directory during write bursts. */
function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void loadModified()
  }, 1500)
}

onMounted(() => {
  void loadModified()
  unsubscribe = window.api.onFsChanged(() => scheduleRefresh())
})

onUnmounted(() => {
  if (refreshTimer) clearTimeout(refreshTimer)
  unsubscribe?.()
})
</script>
