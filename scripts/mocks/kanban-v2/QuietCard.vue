<template>
  <UContextMenu :items="menu">
    <UCard
      variant="subtle"
      :ui="{ body: 'relative flex flex-col gap-2 px-2.5! py-2!' }"
      class="group cursor-pointer select-none transition hover:bg-elevated"
      :class="[
        selected && 'ring-2 ring-inset ring-primary',
        card.status === 'done' && 'opacity-60'
      ]"
      tabindex="0"
      @click="emit('select')"
    >
      <UDropdownMenu
        :items="menu"
        :content="{ align: 'end' }"
      >
        <UButton
          icon="i-lucide-ellipsis"
          color="neutral"
          variant="ghost"
          size="xs"
          class="absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          aria-label="Card actions"
          @click.stop
        />
      </UDropdownMenu>

      <p class="type-item-title line-clamp-3 break-words pr-5 leading-snug text-default">
        {{ card.title }}
      </p>

      <div class="type-micro flex items-center gap-1.5 text-dimmed">
        <UIcon
          v-if="show.priority && card.priority !== 'none'"
          :name="kanbanPriorityIcon(card.priority)"
          :class="['size-3.5 shrink-0', kanbanPriorityColor(card.priority)]"
        />
        <span
          v-if="show.workstream && ws"
          class="size-1.5 shrink-0 rounded-full"
          :style="workstreamDotStyle(ws.color)"
        />
        <span
          v-if="show.id"
          class="tabular-nums"
          >{{ card.id }}</span
        >
        <span
          v-if="show.ticket && card.ticket"
          class="truncate"
          >{{ card.ticket }}</span
        >
        <span
          v-if="show.labels && card.labels?.length"
          class="truncate"
          >{{ card.labels.join(', ') }}</span
        >

        <div class="flex-1" />

        <UTooltip
          v-if="state"
          :text="state.text"
        >
          <UIcon
            :name="state.icon"
            :class="['size-3.5 shrink-0', state.cls, state.spin && 'animate-spin']"
          />
        </UTooltip>
        <UTooltip
          v-if="show.assignee && lead"
          :text="lead.label"
        >
          <span class="flex shrink-0">
            <FamiliarAvatar
              v-if="lead.familiar"
              :look="lead.familiar.look"
              :expression="lead.expression"
              :size="18"
            />
            <UAvatar
              v-else
              :icon="lead.icon"
              :text="lead.text"
              size="3xs"
            />
          </span>
        </UTooltip>
      </div>
    </UCard>
  </UContextMenu>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { kanbanPriorityColor, kanbanPriorityIcon } from '@renderer/utils/kanbanMeta'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { cardMenu } from './cardMenu'
import { cardState } from './cardState'
import { EXPRESSION, WORKSTREAMS, type CardProperty, type MockCard } from './fixtures'

const props = defineProps<{ card: MockCard; visible: Set<CardProperty>; selected?: boolean }>()
const emit = defineEmits<{ select: [] }>()

const show = computed(
  () =>
    Object.fromEntries([...props.visible].map((p) => [p, true])) as Record<CardProperty, boolean>
)
const ws = computed(() => WORKSTREAMS.find((w) => w.tag === props.card.ws))
const state = computed(() => cardState(props.card))
const menu = computed(() => cardMenu(!!props.card.track) as DropdownMenuItem[][])

// One avatar: whoever is doing the work right now, else the first assignee.
const lead = computed(() => {
  const live = props.card.live
  if (live?.kind === 'familiar')
    return { familiar: live.familiar, expression: EXPRESSION[live.state], label: live.text }
  const a = props.card.assignees?.[0]
  if (!a) return null
  if (a.kind === 'familiar')
    return { familiar: a.familiar, expression: EXPRESSION.idle, label: a.familiar.name }
  if (a.kind === 'agent') return { icon: 'i-lucide-bot', label: a.name }
  return { text: 'M', label: 'You' }
})
</script>
