<template>
  <header class="flex flex-col border-b border-default">
    <div class="flex items-center justify-between gap-2 border-b border-default px-3">
      <UTabs
        v-model="activeTab"
        :items="TAB_ITEMS"
        :content="false"
        variant="link"
        color="primary"
        size="xs"
        aria-label="Familiar view"
        class="min-w-0"
        :ui="{ list: 'border-b-0', trigger: 'px-2 py-1.5 gap-1' }"
        data-familiar-view-tabs
      />
      <div
        v-if="job?.chatId"
        class="flex shrink-0 items-center gap-1.5 py-1"
      >
        <SquadSpaceChip
          v-if="job.spaceId"
          :space-id="job.spaceId"
        />
        <UButton
          label="Open job chat"
          icon="i-lucide-arrow-up-right"
          color="neutral"
          variant="ghost"
          size="xs"
          class="shrink-0"
          @click="squad.openJobChat(job.spaceId, job.chatId)"
        />
      </div>
    </div>

    <div class="flex items-center gap-3 px-4 py-2.5">
      <FamiliarAvatar
        :look="squadLook(familiar)"
        :expression="job ? 'working' : familiar.on ? 'idle' : 'asleep'"
        :size="44"
        :badge="false"
        :gaze="180"
        :seed="familiar.id"
      />
      <div class="min-w-0 flex-1">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="type-item-title shrink-0 text-highlighted">{{ familiar.name }}</h2>
          <UBadge
            :label="state.label"
            :color="state.color"
            :icon="state.icon"
            variant="subtle"
            size="sm"
            class="min-w-0"
            :ui="{ leadingIcon: job ? 'animate-spin' : undefined, label: 'truncate' }"
          />
        </div>
        <p class="type-supporting truncate text-muted">{{ familiar.outcome }}</p>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
/**
 * The top of a Familiar's thread (WS37-8, spec-familiar-squad R25; mock
 * `scripts/mocks/squad` Hub tab): who it is, what it owns, and whether it is
 * working, with a way to the running job.
 */
import { computed, onMounted, ref } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import type { Job } from '@shared/familiar/squad'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import { swallowTransient } from '@shared/errorStrategy'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import SquadSpaceChip from './SquadSpaceChip.vue'

const props = withDefaults(
  defineProps<{
    familiar: SquadRosterEntry
    tab?: 'chat' | 'library'
  }>(),
  { tab: 'chat' }
)
const emit = defineEmits<{ 'update:tab': [value: 'chat' | 'library'] }>()

const TAB_ITEMS: TabsItem[] = [
  { label: 'Chat', value: 'chat', icon: 'i-lucide-message-square' },
  { label: 'Library', value: 'library', icon: 'i-lucide-book-marked' }
]

const activeTab = computed<'chat' | 'library'>({
  get: () => props.tab,
  set: (value) => emit('update:tab', value)
})

const squad = useSquadThreads()
const jobs = ref<Job[]>([])

const job = computed(() => jobs.value.find((j) => j.state === 'running') ?? null)

const state = computed(
  (): { label: string; color: 'success' | 'neutral' | 'warning'; icon: string } => {
    if (job.value) {
      return {
        label: `Working · ${job.value.title}`,
        color: 'success',
        icon: 'i-lucide-loader-circle'
      }
    }
    if (!props.familiar.on)
      return { label: 'Switched off', color: 'neutral', icon: 'i-lucide-power' }
    const queued = jobs.value.find((j) => j.state === 'queued' || j.state === 'parked')
    if (queued)
      return { label: `Next up · ${queued.title}`, color: 'warning', icon: 'i-lucide-clock' }
    return { label: 'Idle', color: 'neutral', icon: 'i-lucide-moon' }
  }
)

async function refresh(): Promise<void> {
  jobs.value = await window.api
    .squadJobs(props.familiar.id)
    .catch(swallowTransient([] as Job[], 'thread header: jobs'))
}

useIpcListener(window.api.onSquadChanged, () => void refresh())
onMounted(() => void refresh())
</script>
