<template>
  <!-- The Hub's Spaces column, full width (spec-hub H3–H6). Folded, it is the
       Spaces strip: App.vue swaps one for the other in the same slot. -->
  <nav
    aria-label="Spaces"
    class="flex w-75 flex-col gap-4 py-3 ps-3 pe-1"
  >
    <header class="flex items-center gap-2 pe-2">
      <h2 class="flex-1 text-sm font-semibold text-highlighted">Spaces</h2>
      <UFieldGroup size="xs">
        <UButton
          label="New"
          icon="i-lucide-plus"
          color="neutral"
          variant="subtle"
          @click="openFolder"
        />
        <UDropdownMenu
          :items="newItems"
          :content="{ align: 'end' }"
          size="sm"
        >
          <UButton
            icon="i-lucide-chevron-down"
            aria-label="More ways to add a space"
            color="neutral"
            variant="subtle"
          />
        </UDropdownMenu>
      </UFieldGroup>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pe-2">
      <section
        v-if="active.length"
        class="flex flex-col gap-1.5"
      >
        <p class="type-section-label text-muted">Active</p>
        <UButton
          v-for="space in active"
          :key="space.id"
          color="neutral"
          variant="ghost"
          class="flex-col items-stretch gap-1 rounded-xl border bg-default px-3 py-2.5 text-start transition-colors hover:bg-elevated/60"
          :class="cardClass(space)"
          :aria-current="space.id === lastSpaceId ? 'true' : undefined"
          @click="emit('enter', space.id)"
        >
          <!-- 1: mark, name, status -->
          <span class="flex items-center gap-2">
            <SpaceMark
              :space="space"
              size="sm"
              class="text-xs text-toned"
            />
            <span class="min-w-0 flex-1 truncate text-sm font-semibold text-highlighted">
              {{ space.name }}
            </span>
            <span
              v-if="space.id === lastSpaceId"
              class="type-micro tracking-wider text-primary uppercase"
              >Last</span
            >
            <span
              class="size-2 shrink-0 rounded-full"
              :class="dotClass(space)"
              aria-hidden="true"
            />
          </span>
          <!-- 2: where it runs, which branch -->
          <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
            <UIcon
              :name="locationIcon(space.location)"
              class="size-3.5 shrink-0"
            />
            <span class="shrink-0">{{ space.location }}</span>
            <template v-if="space.branch">
              <UIcon
                name="i-lucide-git-branch"
                class="ms-1 size-3.5 shrink-0"
              />
              <span class="truncate font-mono">{{ space.branch }}</span>
            </template>
          </span>
          <!-- 3: what's running, or what it needs from you -->
          <span
            class="flex min-w-0 items-center gap-1.5 text-xs"
            :class="space.attention.length ? 'text-warning' : 'text-toned'"
          >
            <UIcon
              v-if="space.attention.length"
              name="i-lucide-circle-alert"
              class="size-3.5 shrink-0"
            />
            <span class="truncate">{{ activity(space) }}</span>
          </span>
        </UButton>
      </section>

      <section class="flex flex-col gap-1.5">
        <div class="flex items-center gap-2">
          <p class="type-section-label flex-1 text-muted">Inactive</p>
          <span class="type-micro text-dimmed">{{ inactive.length }}</span>
        </div>
        <UInput
          v-model="filter"
          icon="i-lucide-search"
          placeholder="Filter"
          size="xs"
          variant="soft"
          class="mb-0.5"
        />
        <div class="flex flex-col">
          <UButton
            v-for="entry in filteredInactive"
            :key="entry.key"
            color="neutral"
            variant="ghost"
            size="sm"
            class="gap-2 font-normal text-toned"
            @click="openInactive(entry)"
          >
            <SpaceMark
              :space="entry.space"
              size="sm"
              class="text-[10px] text-dimmed"
            />
            <span class="min-w-0 flex-1 truncate text-start">{{ entry.space.name }}</span>
            <span class="shrink-0 text-xs text-dimmed">{{ entry.when }}</span>
          </UButton>
          <p
            v-if="!filteredInactive.length"
            class="px-2.5 py-1.5 text-xs text-dimmed"
          >
            {{ filter ? 'No matches' : 'Nothing here yet' }}
          </p>
        </div>
      </section>
    </div>

    <footer class="flex items-center pe-2">
      <SpacesProofMenu />
    </footer>
  </nav>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { basename } from 'path-browserify'
import type { DropdownMenuItem } from '@nuxt/ui'
import SpaceMark from './SpaceMark.vue'
import SpacesProofMenu from './SpacesProofMenu.vue'
import { useAppStore } from '@renderer/stores/app'
import { useDialog } from '@renderer/composables/useDialog'
import {
  openWorkspaceFromDialog,
  workspacesEnabled
} from '@renderer/composables/useWorkspaceCommands'
import {
  orderStrip,
  spaceStatus,
  useSpacesStrip,
  type StripSpace
} from '@renderer/composables/useSpacesStrip'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'
import type { RecentProject } from '@renderer/types'

defineProps<{
  /** The space the Hub was entered from, marked so the way back is obvious. */
  lastSpaceId: string | null
}>()
const emit = defineEmits<{ enter: [id: string] }>()

const appStore = useAppStore()
const strip = useSpacesStrip()
const dialog = useDialog()

// Live spaces are cards (H5), pinned ones first as in the strip.
const active = computed(() => {
  const { pinned, others } = orderStrip(strip.spaces.value)
  return [...pinned.filter((s) => s.live), ...others]
})

// --- Inactive: closed mock spaces plus the real recent projects -------------

interface InactiveEntry {
  key: string
  space: StripSpace
  when: string
  /** a real folder to open; mock entries have none */
  path?: string
}

const recents = ref<RecentProject[]>([])
const filter = ref('')

onMounted(async () => {
  try {
    const raw = await window.api.storeGet('recentProjects')
    recents.value = (Array.isArray(raw) ? raw : []).filter(
      (r): r is RecentProject => r && typeof r.path === 'string' && typeof r.name === 'string'
    )
  } catch {
    recents.value = [] // the list is a convenience; an empty one is fine
  }
})

const inactive = computed<InactiveEntry[]>(() => {
  const liveNames = new Set(active.value.map((s) => s.name))
  const mocks = strip.spaces.value
    .filter((s) => !s.live)
    .map((s) => ({ key: s.id, space: s, when: timeAgo(s.lastOpened) }))
  const real = recents.value
    .filter((r) => !liveNames.has(r.name) && !mocks.some((m) => m.space.name === r.name))
    .map((r) => ({
      key: r.path,
      path: r.path,
      when: timeAgo(r.lastOpened),
      space: {
        id: r.path,
        name: r.name,
        location: 'Local',
        branch: null,
        pinned: false,
        live: false,
        openedAt: 0,
        lastOpened: new Date(r.lastOpened).getTime(),
        attention: [],
        agents: [],
        devServers: [],
        board: null
      } satisfies StripSpace
    }))
  return [...mocks, ...real]
})

const filteredInactive = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return q ? inactive.value.filter((e) => e.space.name.toLowerCase().includes(q)) : inactive.value
})

async function openPath(path: string): Promise<void> {
  try {
    const ok = await appStore.openProject({ path, name: basename(path) })
    if (!ok) {
      notifyError({
        title: 'Already open',
        description: 'That project is open in another Kleron window. Switch to that window.'
      })
      return
    }
    strip.enterSpace('current-project')
  } catch (err) {
    notifyError({ title: `Couldn't open ${basename(path)}`, error: err })
  }
}

function openInactive(entry: InactiveEntry): void {
  if (entry.path) void openPath(entry.path)
  else emit('enter', entry.space.id)
}

async function openFolder(): Promise<void> {
  const project = await dialog.openFolder()
  if (project) await openPath(project.path)
}

const newItems = computed<DropdownMenuItem[][]>(() => [
  [
    { label: 'New project', icon: 'i-lucide-folder-plus', onSelect: () => void openFolder() },
    { label: 'Open folder…', icon: 'i-lucide-folder-open', onSelect: () => void openFolder() },
    ...(workspacesEnabled()
      ? [
          {
            label: 'Open workspace…',
            icon: 'i-lucide-columns-2',
            onSelect: () => void openWorkspaceFromDialog()
          }
        ]
      : [])
  ],
  [{ label: 'Add Detached Space…', icon: 'i-lucide-server', disabled: true }]
])

// --- card look -----------------------------------------------------------

/** Same material as a spaced panel card; amber tint when it needs you (no stripes). */
function cardClass(space: StripSpace): string {
  if (space.attention.length) return 'border-warning/40'
  return 'border-default'
}

function dotClass(space: StripSpace): string {
  const status = spaceStatus(space)
  if (status === 'needs-you') return 'bg-warning'
  if (status === 'running') return 'bg-success'
  return 'ring ring-inset ring-accented'
}

function locationIcon(location: string): string {
  if (location.startsWith('SSH')) return 'i-lucide-server'
  if (location === 'Devcontainer') return 'i-lucide-container'
  return 'i-lucide-laptop'
}

function activity(space: StripSpace): string {
  const first = space.attention[0]
  if (first) {
    const more = space.attention.length - 1
    return more ? `${first.label} (+${more})` : first.label
  }
  const agent = space.agents[0]
  if (agent) return `${agent.name} · ${agent.step}`
  if (space.devServers.length) return `Dev server ${space.devServers.join(', ')}`
  return 'Nothing running'
}
</script>
