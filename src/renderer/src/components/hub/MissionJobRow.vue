<template>
  <!-- Unified collapsible Mission milestone row inside a `divide-y` Mission stream card.
       Supports inline Question / Plan / Permission resolution, worktree settlement actions,
       and quick hand-off to HubSideChat. -->
  <UCollapsible
    v-model:open="open"
    :unmount-on-hide="false"
    :data-mission-job-row="milestone.id"
  >
    <button
      type="button"
      data-mission-job-trigger
      class="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-primary cursor-pointer"
    >
      <UIcon
        :name="statusMeta.icon"
        class="size-4 shrink-0"
        :class="statusMeta.tone"
      />
      <span
        class="min-w-0 flex-1 truncate text-xs"
        :class="
          milestone.status === 'done' ? 'line-through text-muted' : 'font-medium text-highlighted'
        "
      >
        {{ milestone.title }}
      </span>
      <span class="shrink-0 text-xs text-muted">
        {{ targetLabel }}
      </span>
      <span
        class="shrink-0 text-xs"
        :class="stepTone"
        data-mission-job-status
      >
        {{ stepLabel }}
      </span>
      <UIcon
        name="i-tabler-chevron-down"
        class="size-3.5 shrink-0 text-muted transition-transform duration-150"
        :class="open && 'rotate-180'"
      />
    </button>

    <template #content>
      <div
        data-mission-job-content
        class="flex flex-col gap-2.5 border-t border-default/60 bg-elevated/25 px-3.5 py-3"
      >
        <HubSquadAsk
          v-if="matchingSquadAsk"
          :ask="matchingSquadAsk.ask"
          :space-name="targetLabel"
        />

        <ChatPermissionPrompt
          v-else-if="livePermissions.length > 0 && milestone.childChatId"
          :requests="livePermissions"
          :conversation-id="milestone.childChatId"
          :background="true"
          @resume="onPermissionResume"
          @lost="onPermissionLost"
        />

        <p
          v-if="milestone.summary"
          class="text-xs leading-5 text-default"
        >
          {{ milestone.summary }}
        </p>

        <div
          v-if="milestone.error"
          data-mission-job-error
          class="flex items-start gap-2 rounded-lg border border-error/25 bg-error/5 px-3 py-2 text-xs text-error"
        >
          <UIcon
            name="i-tabler-alert-circle"
            class="mt-0.5 size-3.5 shrink-0"
          />
          <span class="min-w-0 flex-1 break-words">{{ milestone.error }}</span>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <MissionSettlementBadge
            v-if="milestone.worktreePath || milestone.settlementStatus"
            :status="milestone.settlementStatus"
            :has-worktree="Boolean(milestone.worktreePath)"
            :show-actions="Boolean(milestone.worktreePath)"
            :busy-mode="missionsStore.settlingByMilestone[milestone.id] ?? null"
            @settle="onSettle"
          />
          <span
            v-else-if="milestone.branchName"
            class="inline-flex items-center gap-1 text-xs font-mono text-muted"
          >
            <UIcon
              name="i-tabler-git-branch"
              class="size-3.5 shrink-0"
            />
            <span class="truncate">{{ milestone.branchName }}</span>
          </span>
          <div class="ms-auto">
            <UButton
              v-if="canOpenSideChat"
              label="Open side chat"
              icon="i-tabler-layout-sidebar-right"
              size="xs"
              color="neutral"
              variant="ghost"
              data-mission-job-open-sidechat
              @click="openSideChat"
            />
          </div>
        </div>
      </div>
    </template>
  </UCollapsible>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type {
  MilestoneStatus,
  MissionMilestoneRecord,
  MissionSettlementMode,
  MissionWithMilestones
} from '@shared/missions'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import HubSquadAsk from './HubSquadAsk.vue'
import MissionSettlementBadge from './MissionSettlementBadge.vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useInlinePermissionResolve } from '@renderer/composables/useInlinePermissionResolve'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useChatStore } from '@renderer/stores/chat'
import { useMissionsStore } from '@renderer/stores/missions'
import { notifyError } from '@renderer/utils/notifyError'

const props = withDefaults(
  defineProps<{
    mission: MissionWithMilestones
    milestone: MissionMilestoneRecord
    defaultOpen?: boolean
  }>(),
  {
    defaultOpen: undefined
  }
)

const missionsStore = useMissionsStore()
const chatStore = useChatStore()
const sideChat = useHubSideChat()
const strip = useSpacesStrip()
const squadThreads = useSquadThreads()
const needsYou = useNeedsYou()
const resolver = useInlinePermissionResolve({ background: true })

const open = ref(
  props.defaultOpen ??
    (props.milestone.status === 'needs-you' || props.milestone.status === 'failed')
)

// Auto-expand when a milestone enters needs-you so the inline prompt surfaces immediately.
watch(
  () => props.milestone.status,
  (status, prev) => {
    if (status === 'needs-you' && prev !== 'needs-you') {
      open.value = true
    }
  }
)

const livePermissions = computed(() =>
  props.milestone.childChatId ? chatStore.getPermissionsFor(props.milestone.childChatId) : []
)

const matchingSquadAsk = computed(() => {
  const chatId = props.milestone.childChatId
  if (!chatId) return null
  for (const item of needsYou.value) {
    if (item.target.kind === 'squad' && item.target.ask.job?.chatId === chatId) {
      return item.target
    }
  }
  return null
})

const statusMeta = computed<{ icon: string; tone: string }>(() => {
  const status: MilestoneStatus = props.milestone.status
  switch (status) {
    case 'done':
      return { icon: 'i-tabler-circle-check-filled', tone: 'text-success' }
    case 'needs-you':
      return { icon: 'i-tabler-alert-circle', tone: 'text-warning' }
    case 'running':
      return { icon: 'i-tabler-loader-2', tone: 'animate-spin text-primary' }
    case 'failed':
      return { icon: 'i-tabler-x-circle', tone: 'text-error' }
    case 'interrupted':
      return { icon: 'i-tabler-alert-triangle', tone: 'text-warning' }
    case 'queued':
    default:
      return { icon: 'i-tabler-clock', tone: 'text-dimmed' }
  }
})

const stepLabel = computed(() => {
  switch (props.milestone.status) {
    case 'needs-you':
      return 'Needs you'
    case 'running':
      return 'Running'
    case 'done':
      return 'Done'
    case 'failed':
      return 'Failed'
    case 'interrupted':
      return 'Interrupted'
    case 'queued':
    default:
      return 'Queued'
  }
})

const stepTone = computed(() => {
  switch (props.milestone.status) {
    case 'needs-you':
      return 'font-medium text-warning'
    case 'failed':
      return 'font-medium text-error'
    case 'running':
      return 'text-primary'
    case 'done':
      return 'text-success'
    case 'interrupted':
      return 'text-warning'
    default:
      return 'text-muted'
  }
})

const targetLabel = computed(() => {
  if (props.milestone.targetKind === 'familiar' && props.milestone.familiarId) {
    return squadThreads.nameOf(props.milestone.familiarId)
  }
  if (props.milestone.spaceId) {
    return (
      strip.registry.entries.value.find((e) => e.id === props.milestone.spaceId)?.name ??
      props.milestone.spaceId
    )
  }
  return 'Hub'
})

const canOpenSideChat = computed(() =>
  Boolean(
    (props.milestone.targetKind === 'familiar' && props.milestone.familiarId) ||
    props.milestone.spaceId
  )
)

function openSideChat(): void {
  if (props.milestone.targetKind === 'familiar' && props.milestone.familiarId) {
    sideChat.openFamiliar(props.milestone.familiarId, props.milestone.childChatId)
    return
  }
  if (props.milestone.spaceId) {
    sideChat.openSpace(props.milestone.spaceId, props.milestone.childChatId)
  }
}

async function onPermissionResume(text: string): Promise<void> {
  if (!props.milestone.childChatId) return
  await resolver.resumeConversation(props.milestone.childChatId, text)
}

function onPermissionLost(text: string): void {
  if (!props.milestone.childChatId) return
  chatStore.setDraftFor(props.milestone.childChatId, text)
}

async function onSettle(mode: MissionSettlementMode): Promise<void> {
  try {
    const res = await missionsStore.settleMilestone({
      missionId: props.mission.id,
      milestoneId: props.milestone.id,
      mode
    })
    if (res && !res.ok && res.error) {
      notifyError({ title: `Couldn't settle "${props.milestone.title}"`, description: res.error })
    }
  } catch (err) {
    notifyError({ title: `Couldn't settle "${props.milestone.title}"`, error: err })
  }
}
</script>
