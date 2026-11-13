<template>
  <div class="flex w-72 flex-col gap-3 p-3">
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
              name="i-lucide-git-branch"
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

    <template v-if="space.live">
      <ul
        v-if="space.attention.length"
        class="flex flex-col gap-1"
      >
        <li
          v-for="item in space.attention"
          :key="item.at"
          class="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/5 px-2 py-1.5"
        >
          <UIcon
            :name="attentionIcon(item.kind)"
            class="mt-0.5 size-3.5 shrink-0 text-warning"
          />
          <span class="type-supporting min-w-0 flex-1">{{ item.label }}</span>
          <span class="type-micro shrink-0 text-dimmed">{{ ago(item.at) }}</span>
        </li>
      </ul>

      <div
        v-if="space.agents.length"
        class="flex flex-col gap-1"
      >
        <div class="type-section-label text-dimmed">Agents</div>
        <div
          v-for="agent in space.agents"
          :key="agent.name"
          class="type-supporting flex items-center gap-2"
        >
          <UIcon
            name="i-lucide-bot"
            class="size-3.5 text-muted"
          />
          <span class="text-highlighted">{{ agent.name }}</span>
          <span class="truncate text-muted">{{ agent.step }}</span>
        </div>
      </div>

      <div
        v-if="space.devServers.length || space.board"
        class="type-supporting flex flex-wrap items-center gap-x-3 gap-y-1 text-muted"
      >
        <span
          v-for="port in space.devServers"
          :key="port"
          class="flex items-center gap-1"
        >
          <UIcon
            name="i-lucide-server"
            class="size-3.5"
          />
          {{ port }}
        </span>
        <span
          v-if="space.board"
          class="flex items-center gap-1"
        >
          <UIcon
            name="i-lucide-kanban"
            class="size-3.5"
          />
          {{ space.board.todo }} to do · {{ space.board.doing }} doing ·
          {{ space.board.review }} review
        </span>
      </div>

      <p
        v-if="!space.attention.length && !space.agents.length && !space.devServers.length"
        class="type-supporting text-muted"
      >
        Open, nothing running.
      </p>
    </template>

    <p
      v-else
      class="type-supporting text-muted"
    >
      Not open. Last opened {{ ago(space.lastOpened) }}.
    </p>

    <div class="flex items-center justify-between gap-2 border-t border-default pt-2">
      <span class="type-micro text-dimmed">
        {{
          current
            ? 'You are here'
            : space.live
              ? 'Click the tile to switch'
              : 'Click the tile to open'
        }}
      </span>
      <div class="flex items-center gap-1">
        <UButton
          :icon="space.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin'"
          :aria-label="space.pinned ? 'Unpin' : 'Pin'"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="emit('toggle-pin')"
        />
        <UButton
          v-if="space.live && !current"
          label="Suspend"
          icon="i-lucide-pause"
          color="neutral"
          variant="soft"
          size="xs"
          @click="emit('suspend')"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  spaceStatus,
  svgMask,
  type SpaceAttention,
  type StripSpace
} from '@renderer/composables/useSpacesStrip'

const props = defineProps<{ space: StripSpace; current: boolean }>()
const emit = defineEmits<{ suspend: []; 'toggle-pin': [] }>()

const status = computed(() => spaceStatus(props.space))
const mask = computed(() => svgMask(props.space.icon))

const statusLabel = computed(() => {
  if (!props.space.live) return 'Not open'
  return { running: 'Running', idle: 'Idle', 'needs-you': 'Needs you' }[status.value]
})

const statusColor = computed(() => {
  if (!props.space.live) return 'neutral' as const
  return ({ running: 'success', idle: 'neutral', 'needs-you': 'warning' } as const)[status.value]
})

const locationIcon = computed(() => {
  if (props.space.location.startsWith('SSH')) return 'i-lucide-server-cog'
  if (props.space.location === 'Devcontainer') return 'i-lucide-container'
  return 'i-lucide-folder'
})

function attentionIcon(kind: SpaceAttention['kind']): string {
  return {
    permission: 'i-lucide-shield-question',
    ask_user: 'i-lucide-message-circle-question',
    approval: 'i-lucide-stamp',
    unreachable: 'i-lucide-unplug'
  }[kind]
}

function ago(at: number): string {
  const mins = Math.round((Date.now() - at) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}
</script>
