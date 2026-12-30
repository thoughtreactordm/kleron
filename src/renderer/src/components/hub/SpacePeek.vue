<template>
  <!-- The peek: the strip's hover sheet and the Hub's right column. Each caller sets its width. -->
  <div class="flex flex-col gap-3 p-3">
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <div class="type-item-title flex items-center gap-1.5 truncate">
          <span
            v-if="mask"
            class="size-4 shrink-0 bg-current"
            :style="{
              maskImage: mask,
              maskSize: 'contain',
              maskRepeat: 'no-repeat',
              maskPosition: 'center'
            }"
            aria-hidden="true"
          />
          <img
            v-else-if="space.icon"
            :src="space.icon"
            alt=""
            class="size-4 shrink-0 object-contain"
          />
          <span class="truncate">{{ space.name }}</span>
        </div>
        <div class="type-supporting flex items-center gap-1 truncate text-muted">
          <UIcon
            :name="locationIcon"
            class="size-3.5 shrink-0"
          />
          <span class="truncate">{{ space.location }}</span>
          <template v-if="space.branch">
            <span class="text-dimmed">·</span>
            <UIcon
              name="i-tabler-git-branch"
              class="size-3.5 shrink-0"
            />
            <span class="truncate">{{ space.branch }}</span>
          </template>
        </div>
      </div>
      <UBadge
        :label="statusLabel"
        :color="statusColor"
        variant="soft"
        size="sm"
        class="shrink-0"
      />
    </div>

    <!-- What waits on you (pending approvals and questions), then, for a live
         space, its running chats with their current step, its dev servers and
         its board. Clicking a waiting or running row pops floating SideChat
         without leaving the current space. -->
    <ul
      v-if="space.attention.length"
      class="flex flex-col gap-1"
      aria-label="Waiting items"
    >
      <li
        v-for="(item, i) in space.attention"
        :key="item.conversationId ?? i"
      >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          block
          class="h-auto cursor-pointer items-start justify-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5 text-start font-normal hover:bg-warning/10"
          :aria-label="`Inspect ${item.label} in ${space.name}`"
          :data-peek-attention="item.conversationId ?? String(i)"
          @click="openSideChat(item.conversationId ?? null)"
        >
          <UIcon
            :name="attentionIcon(item.kind)"
            class="mt-0.5 size-3.5 shrink-0 text-warning"
          />
          <span class="type-supporting min-w-0 flex-1 whitespace-normal text-default">
            {{ item.label }}
          </span>
          <span class="type-micro shrink-0 text-dimmed">{{ ago(item.createdAt) }}</span>
        </UButton>
      </li>
    </ul>

    <ul
      v-if="space.agents.length"
      class="flex flex-col gap-1"
      aria-label="Running agents"
    >
      <li
        v-for="(agent, i) in space.agents"
        :key="agent.conversationId ?? i"
      >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          block
          class="h-auto cursor-pointer justify-start gap-2 rounded-md px-2 py-1.5 text-start font-normal"
          :aria-label="`Open ${agent.name} in side chat`"
          :data-peek-agent="agent.conversationId ?? String(i)"
          @click="openSideChat(agent.conversationId ?? null)"
        >
          <UIcon
            name="i-tabler-loader-2"
            class="size-3.5 shrink-0 animate-spin text-success motion-reduce:animate-none"
          />
          <span class="type-supporting min-w-0 flex-1 truncate text-default">
            {{ agent.name }}
          </span>
          <span class="type-micro max-w-1/2 shrink-0 truncate text-muted">{{ agent.step }}</span>
        </UButton>
      </li>
    </ul>

    <ul
      v-if="space.devServers.length"
      class="flex flex-col gap-1"
      aria-label="Dev servers"
    >
      <li
        v-for="server in space.devServers"
        :key="server"
        class="type-supporting flex items-center gap-2 text-toned"
      >
        <UIcon
          name="i-tabler-server"
          class="size-3.5 shrink-0 text-success"
        />
        <span class="min-w-0 truncate font-mono">{{ server }}</span>
      </li>
    </ul>

    <div
      v-if="space.live && space.board"
      class="grid grid-cols-3 gap-1.5"
      aria-label="Board"
    >
      <div
        v-for="column in boardColumns"
        :key="column.label"
        class="fx-well flex flex-col rounded-md bg-elevated/50 px-2 py-1"
      >
        <span class="type-item-title tabular-nums">{{ column.count }}</span>
        <span class="type-micro truncate text-muted">{{ column.label }}</span>
      </div>
    </div>

    <p class="type-supporting text-muted">
      {{
        space.live
          ? `Opened ${ago(space.lastOpened)}.`
          : space.suspended
            ? `Suspended. Last opened ${ago(space.lastOpened)}.`
            : `Not open. Last opened ${ago(space.lastOpened)}.`
      }}
    </p>

    <div class="flex flex-col gap-2">
      <USeparator />
      <div class="flex items-center justify-between gap-2">
        <span class="type-micro text-dimmed">
          {{
            isHere
              ? 'You are here'
              : (hint ??
                (space.live
                  ? 'Click the tile to switch'
                  : space.suspended
                    ? 'Click the tile to resume'
                    : 'Click the tile to open'))
          }}
        </span>
        <div class="flex items-center gap-1">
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
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import {
  spaceStatus,
  svgMask,
  attentionIcon,
  type StripSpace
} from '@renderer/composables/useSpacesStrip'

const props = defineProps<{
  space: StripSpace
  current: boolean
  /** It is on screen, not behind the Hub; defaults to `current`. Open is offered unless it is. */
  here?: boolean
  /** The footer's hint in place of the strip's "Click the tile to …". */
  hint?: string
}>()
const emit = defineEmits<{ open: []; 'toggle-pin': []; suspend: []; close: []; dismiss: [] }>()

const sideChat = useHubSideChat()

function openSideChat(conversationId: string | null): void {
  sideChat.openSpace(props.space.id, conversationId)
  emit('dismiss')
}

const isHere = computed(() => props.here ?? props.current)

// Open, then Suspend and Close for a live space. A suspended one can only be closed, which drops
// its tile to the Hub's Inactive list.
const actions = computed(() => [
  ...(isHere.value
    ? []
    : [
        {
          label: props.space.suspended ? 'Resume' : 'Open',
          icon: 'i-tabler-arrow-right',
          run: () => emit('open')
        }
      ]),
  {
    label: props.space.pinned ? 'Unpin' : 'Pin',
    icon: props.space.pinned ? 'i-tabler-pin-off' : 'i-tabler-pin',
    run: () => emit('toggle-pin')
  },
  ...(props.space.live
    ? [{ label: 'Suspend', icon: 'i-tabler-player-pause', run: () => emit('suspend') }]
    : []),
  ...(props.space.live || props.space.suspended
    ? [{ label: 'Close', icon: 'i-tabler-power', run: () => emit('close') }]
    : [])
])

const boardColumns = computed(() => {
  const board = props.space.board
  return board
    ? [
        { label: 'To do', count: board.todo },
        { label: 'In progress', count: board.doing },
        { label: 'In review', count: board.review }
      ]
    : []
})

const status = computed(() => spaceStatus(props.space))
const mask = computed(() => svgMask(props.space.icon))

const statusLabel = computed(() => {
  if (props.space.suspended) return 'Suspended'
  if (!props.space.live) return 'Not open'
  return { running: 'Running', idle: 'Idle', 'needs-you': 'Needs you' }[status.value]
})

const statusColor = computed(() => {
  if (!props.space.live) return 'neutral' as const
  return ({ running: 'success', idle: 'neutral', 'needs-you': 'warning' } as const)[status.value]
})

const locationIcon = computed(() => {
  if (props.space.location.startsWith('SSH')) return 'i-tabler-server-cog'
  if (props.space.location === 'Devcontainer') return 'i-tabler-container'
  return 'i-tabler-folder'
})

function ago(at: number): string {
  const mins = Math.round((Date.now() - at) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}
</script>
