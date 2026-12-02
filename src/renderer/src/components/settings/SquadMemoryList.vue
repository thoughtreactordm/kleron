<template>
  <!-- The squad's memory (spec-familiar-squad §9, U27): "about you", each
       Familiar's own notes against its cap, and the spaces' notes. A click opens
       the entry's file in the editor; delete asks first (R14). It follows
       `squad:changed`, which every memory write sends, and rereads as the
       pointer comes back from the editor, for your own edits. -->
  <div
    class="space-y-4"
    @pointerenter="refreshSoon"
  >
    <div>
      <p class="type-section-label">Memory</p>
      <p class="type-supporting text-muted">
        What the squad remembers between jobs. Click an entry to edit its file. Each Familiar keeps
        up to {{ SQUAD_MEMORY_CAP }} of its own.
      </p>
    </div>

    <!-- A failed read shows here, in place of the lists (SQ5), and keeps any it had. -->
    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      title="Couldn't read the squad's memory"
      :description="loadError"
      :actions="[
        {
          label: 'Retry',
          color: 'neutral',
          variant: 'outline',
          loading: retrying,
          onClick: retry
        }
      ]"
    />

    <div
      v-if="!items && !loadError"
      class="flex flex-col gap-2"
    >
      <USkeleton
        v-for="n in 2"
        :key="n"
        class="h-10"
      />
    </div>

    <UCard
      v-for="group in items ? groups : []"
      :key="group.key"
      variant="outline"
      :ui="{ header: 'px-4 py-2.5 sm:px-4', body: 'p-0 sm:p-0' }"
    >
      <template #header>
        <div class="flex items-center gap-2">
          <UIcon
            :name="group.icon"
            class="size-4 text-muted"
          />
          <h3 class="type-item-title flex-1 text-highlighted">{{ group.title }}</h3>
          <span
            class="type-micro"
            :class="group.full ? 'text-warning' : 'text-dimmed'"
            >{{ group.count }}</span
          >
        </div>
      </template>
      <p
        v-if="!group.entries.length"
        class="type-supporting px-4 py-2.5 text-muted"
      >
        Nothing remembered yet.
      </p>
      <ul
        v-else
        class="divide-y divide-default"
      >
        <li
          v-for="e in group.entries"
          :key="e.file"
          class="flex items-center gap-2 py-1 pr-2 pl-1"
        >
          <UButton
            :label="e.summary"
            color="neutral"
            variant="ghost"
            size="sm"
            class="min-w-0 flex-1"
            :ui="{ label: 'truncate' }"
            :title="`Open ${e.id}.md`"
            @click="open(e)"
          />
          <UBadge
            :label="e.type"
            color="neutral"
            variant="soft"
            size="sm"
          />
          <UBadge
            :label="scopeLabel(e)"
            :color="e.scope.kind === 'you' ? 'primary' : 'neutral'"
            variant="outline"
            size="sm"
          />
          <span class="type-micro w-20 shrink-0 text-right text-dimmed">{{ usedLabel(e) }}</span>
          <UButton
            icon="i-lucide-trash-2"
            color="neutral"
            variant="ghost"
            size="xs"
            :aria-label="`Delete ${e.summary}`"
            @click="askDelete(e)"
          />
        </li>
      </ul>
    </UCard>

    <UModal
      v-model:open="confirmOpen"
      title="Delete this memory?"
      :description="
        deleting ? `“${deleting.summary}” goes for good: no job will see it again.` : ''
      "
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="confirmOpen = false"
          />
          <UButton
            label="Delete"
            color="error"
            :loading="deleteRunning"
            @click="runDelete"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { SQUAD_MEMORY_CAP, type SquadMemoryItem } from '@shared/familiar/squad'
import { useOpenSquadFile } from '@renderer/composables/useFamiliarControls'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { errorMessage } from '@shared/errorStrategy'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

const squad = useSquadStatusStore()
const strip = useSpacesStrip()
const openSquadFile = useOpenSquadFile()

/** Every entry on disk; null until the first read. */
const items = ref<SquadMemoryItem[] | null>(null)
/** Why the last read failed, shown in place of the lists; null once a read works. */
const loadError = ref<string | null>(null)
const retrying = ref(false)

let seq = 0
async function refresh(): Promise<void> {
  const n = ++seq
  try {
    const next = await window.api.squadMemory()
    if (n !== seq) return
    items.value = next
    loadError.value = null
  } catch (error) {
    if (n === seq) loadError.value = errorMessage(error)
  }
}

async function retry(): Promise<void> {
  retrying.value = true
  try {
    await refresh()
  } finally {
    retrying.value = false
  }
}

// A running job writes and recalls in bursts: one read per burst.
let timer: ReturnType<typeof setTimeout> | null = null
function refreshSoon(): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void refresh()
  }, 150)
}

useIpcListener(window.api.onSquadChanged, refreshSoon)
onMounted(() => {
  squad.ensureLoaded()
  void refresh()
})
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

/** Familiar names by id, from the squad list. */
const names = computed(
  () => new Map((squad.list?.familiars ?? []).map((f) => [f.id, f.name] as const))
)
const spaceNames = computed(() => new Map(strip.spaces.value.map((s) => [s.id, s.name] as const)))

function scopeLabel(e: SquadMemoryItem): string {
  if (e.scope.kind === 'you') return 'about you'
  if (e.scope.kind === 'space') return spaceNames.value.get(e.scope.spaceId) ?? 'a space'
  return names.value.get(e.scope.familiar) ?? e.scope.familiar
}

function usedLabel(e: SquadMemoryItem): string {
  return e.usedAt === undefined ? 'not used yet' : `used ${timeAgo(e.usedAt)}`
}

/** Most recently used first, then newest: the order a brief lists them. */
function byUse(a: SquadMemoryItem, b: SquadMemoryItem): number {
  return (b.usedAt ?? -1) - (a.usedAt ?? -1) || b.createdAt - a.createdAt
}

interface Group {
  key: string
  title: string
  icon: string
  entries: SquadMemoryItem[]
  count: string
  full: boolean
}

/** "About you", every Familiar in the squad (and any folder left by a removed one), then the spaces' notes. */
const groups = computed<Group[]>(() => {
  const all = items.value ?? []
  const you = all.filter((e) => e.scope.kind === 'you').sort(byUse)
  const own = new Map<string, SquadMemoryItem[]>()
  for (const f of squad.list?.familiars ?? []) own.set(f.id, [])
  for (const e of all) {
    if (e.scope.kind !== 'familiar') continue
    const list = own.get(e.scope.familiar) ?? []
    list.push(e)
    own.set(e.scope.familiar, list)
  }
  const spaces = all.filter((e) => e.scope.kind === 'space').sort(byUse)

  const out: Group[] = [
    {
      key: 'you',
      title: 'About you',
      icon: 'i-lucide-user',
      entries: you,
      count: String(you.length),
      full: false
    }
  ]
  for (const [id, entries] of own) {
    out.push({
      key: `familiar:${id}`,
      title: names.value.get(id) ?? id,
      icon: 'i-lucide-paw-print',
      entries: entries.sort(byUse),
      count: `${entries.length}/${SQUAD_MEMORY_CAP}`,
      full: entries.length >= SQUAD_MEMORY_CAP
    })
  }
  if (spaces.length) {
    out.push({
      key: 'spaces',
      title: 'Space notes',
      icon: 'i-lucide-layers',
      entries: spaces,
      count: String(spaces.length),
      full: false
    })
  }
  return out
})

async function open(e: SquadMemoryItem): Promise<void> {
  try {
    await openSquadFile(e.file)
  } catch (error) {
    notifyError({ title: `Couldn't open ${e.id}.md`, error })
  }
}

const confirmOpen = ref(false)
const deleting = ref<SquadMemoryItem | null>(null)
const deleteRunning = ref(false)

function askDelete(e: SquadMemoryItem): void {
  deleting.value = e
  confirmOpen.value = true
}

async function runDelete(): Promise<void> {
  const e = deleting.value
  if (!e) return
  deleteRunning.value = true
  try {
    await window.api.squadForgetMemory({ id: e.id, scope: e.scope })
    confirmOpen.value = false
    await refresh()
  } catch (error) {
    notifyError({ title: `Couldn't delete ${e.id}.md`, error })
  } finally {
    deleteRunning.value = false
  }
}
</script>
