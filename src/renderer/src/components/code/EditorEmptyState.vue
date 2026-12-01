<template>
  <PanelEmpty
    icon="i-lucide-code-2"
    :title="groups.length > 0 ? 'Pick up where you left off' : 'Open a file to start editing'"
    :description="
      groups.length > 0
        ? 'Open a recent file below, or find one with the palette.'
        : 'Pick a file from the explorer, or find one with the palette.'
    "
  >
    <template #action>
      <div class="flex w-full max-w-md flex-col items-stretch gap-4">
        <div class="flex justify-center">
          <UButton
            icon="i-lucide-search"
            label="Find file…"
            color="primary"
            @click="onFindFile"
          />
        </div>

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
import { useCodeStore } from '@renderer/stores/code'
import { useAppStore } from '@renderer/stores/app'
import { useCommandPaletteStore } from '@renderer/stores/commandPalette'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { isMediaPath } from '@renderer/composables/useMediaPanel'
import { parseArtifactPath } from '@shared/artifacts'
import { resolveProjectFilePath } from '@renderer/utils/resolveProjectFilePath'
import { fileIcon } from '@renderer/utils/fileIcon'
import { timeAgo } from '@renderer/utils/timeAgo'
import PanelEmpty from '@renderer/components/panels/_shared/PanelEmpty.vue'

/** How many entries each section surfaces. */
const MAX_PER_GROUP = 5

const props = defineProps<{
  /** Editor instance the click should fill — the panel showing this state. */
  instanceId?: string
}>()

const codeStore = useCodeStore()
const appStore = useAppStore()
const paletteStore = useCommandPaletteStore()
const editorPanel = useEditorPanel()

interface RecentFile {
  /** Absolute path — the identity the editor opens on. */
  path: string
  /** Path relative to the project root, for the dimmed directory label. */
  relativePath: string
  /** Epoch ms the file was last written; absent when we only know it was opened. */
  modified?: number
}

const projectRoot = computed(() => appStore.currentProject?.path ?? '')

/** Files listed by the main process, newest-written first. */
const modifiedFiles = ref<RecentFile[]>([])

/**
 * Worth offering from the disk listing. Prose and artifacts have panels of their
 * own and would crowd out the code in a docs-heavy repo; media is not text at
 * all. The opened list needs no such filter — reaching it means the file was
 * already in an editor tab.
 */
function isCodeFile(path: string): boolean {
  if (path.split('.').pop()?.toLowerCase() === 'md') return false
  if (isMediaPath(path)) return false
  if (parseArtifactPath(path)) return false
  return true
}

function toRelative(absolute: string): string {
  const root = projectRoot.value.replace(/[\\/]+$/, '')
  const norm = absolute.replace(/\\/g, '/')
  const normRoot = root.replace(/\\/g, '/')
  return normRoot && norm.startsWith(`${normRoot}/`) ? norm.slice(normRoot.length + 1) : norm
}

/** Recently *opened* — this editor's own history, newest first. */
const opened = computed<RecentFile[]>(() =>
  codeStore.recents.slice(0, MAX_PER_GROUP).map((path) => ({
    path,
    relativePath: toRelative(path)
  }))
)

/**
 * Recently *modified* on disk, minus anything already listed above. This is the
 * section that carries a fresh checkout — nothing has been opened yet, but the
 * files an agent or a rebase just touched are the ones worth looking at.
 */
const modified = computed<RecentFile[]>(() => {
  // Keyed on the normalised path: the two lists reach us by different routes,
  // and on Windows one can carry backslashes where the other carries slashes.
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
      .filter((f) => isCodeFile(f.path))
      .map((f) => ({
        path: resolveProjectFilePath(f.path, root),
        relativePath: f.path,
        modified: f.modified
      }))
  } catch (err) {
    console.warn('[editor:empty-state] could not list recent files', err)
    modifiedFiles.value = []
  }
}

function onFindFile(): void {
  paletteStore.open('file')
}

async function onOpen(file: RecentFile): Promise<void> {
  // The click may not have marked this panel active yet, and `openFile` resolves
  // its target from the active instance — so the file would land in whichever
  // editor the user last touched rather than the empty one they clicked in.
  if (props.instanceId) codeStore.setActiveInstance(props.instanceId)
  // `openFile` reports its own failure and resolves false rather than throwing.
  const opened = await editorPanel.openFile(file.path, { pin: true, focus: true })
  if (!opened) {
    // Deleted, renamed, or moved out from under the list — drop it rather than
    // leaving a row that does nothing when clicked.
    codeStore.forgetRecent(file.path)
    modifiedFiles.value = modifiedFiles.value.filter((f) => f.path !== file.path)
  }
}

let unsubscribe: (() => void) | null = null
let refreshTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Re-listing means stat'ing every file in the project, and `fs:changed` fires
 * per directory — a build or an agent's write burst would otherwise kick off
 * dozens of full walks. Trailing edge only; nothing here is time-critical.
 */
function scheduleRefresh(): void {
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void loadModified()
  }, 1500)
}

onMounted(() => {
  void loadModified()
  // The watcher is the only signal that the ordering has gone stale — an agent
  // writing while this panel sits empty is the common case.
  unsubscribe = window.api.onFsChanged(() => scheduleRefresh())
})

onUnmounted(() => {
  if (refreshTimer) clearTimeout(refreshTimer)
  unsubscribe?.()
})
</script>
