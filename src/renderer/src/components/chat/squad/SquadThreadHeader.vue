<template>
  <header class="flex shrink-0 flex-col">
    <div class="flex items-center justify-between gap-2 border-b border-default px-2.5">
      <div class="flex min-w-0 items-center gap-1.5">
        <slot name="leading" />
        <USeparator
          v-if="$slots.leading"
          orientation="vertical"
          class="h-4"
        />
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
      </div>
      <div class="flex shrink-0 items-center gap-0.5 py-1">
        <template v-if="job?.chatId">
          <SquadSpaceChip
            v-if="job.spaceId"
            :space-id="job.spaceId"
            class="me-1"
          />
          <UButton
            label="Open job chat"
            icon="i-tabler-arrow-up-right"
            color="neutral"
            variant="ghost"
            size="xs"
            class="me-0.5 shrink-0"
            @click="squad.openJobChat(job.spaceId, job.chatId)"
          />
          <USeparator
            orientation="vertical"
            class="mx-0.5 h-3.5"
          />
        </template>
        <UTooltip
          v-for="action in actions"
          :key="action.label"
          :text="action.label"
        >
          <UButton
            :icon="action.icon"
            :aria-label="action.label"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="action.run"
          />
        </UTooltip>
      </div>
    </div>

    <div class="flex items-center gap-2 border-b border-default px-3 py-1.5">
      <div class="relative shrink-0">
        <FamiliarAvatar
          :look="squadLook(familiar)"
          :expression="expression"
          :size="24"
          :badge="false"
          :seed="familiar.id"
        />
        <span
          v-if="isLiveWorking"
          data-testid="thread-header-live-pulse"
          class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-primary ring-2 ring-default animate-pulse"
          aria-hidden="true"
        />
      </div>
      <h2 class="type-item-title shrink-0 text-highlighted">{{ familiar.name }}</h2>
      <UBadge
        :label="controls.badge.value.label"
        :color="controls.badge.value.color"
        variant="soft"
        size="xs"
        class="shrink-0"
      />
      <p class="type-micro min-w-0 flex-1 truncate text-muted">{{ familiar.outcome }}</p>
    </div>
  </header>
</template>

<script setup lang="ts">
/**
 * The top of a Familiar's thread view: tab/action bar and compact identity strip, with the Hub
 * Chats trigger on the leading edge of the tab bar.
 */
import { computed } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { presentFamiliarStatus } from '@renderer/composables/presentFamiliarStatus'
import { useFamiliarControls, type FamiliarAction } from '@renderer/composables/useFamiliarControls'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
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
  { label: 'Chat', value: 'chat', icon: 'i-tabler-message' },
  { label: 'Library', value: 'library', icon: 'i-tabler-bookmark' }
]

const activeTab = computed<'chat' | 'library'>({
  get: () => props.tab,
  set: (value) => emit('update:tab', value)
})

const squad = useSquadThreads()
const squadStatus = useSquadStatusStore()
squadStatus.ensureLoaded()

const status = computed(() => squadStatus.statusFor(props.familiar.id))
const job = computed(() => status.value?.job ?? null)
const isLiveWorking = computed(() => Boolean(job.value) || status.value?.state === 'working')
const expression = computed(
  () =>
    presentFamiliarStatus({
      status: status.value,
      on: props.familiar.on,
      allPaused: Boolean(squadStatus.summary?.paused)
    }).expression
)

const controls = useFamiliarControls(
  () => props.familiar,
  () => status.value,
  () => false
)

const actions = computed((): FamiliarAction[] => [
  ...(controls.pause.value ? [controls.pause.value] : []),
  controls.domainFile.value,
  controls.settings.value
])
</script>
