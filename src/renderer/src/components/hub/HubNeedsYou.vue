<template>
  <!-- What waits on you in every live space (spec-hub H7), above Familiar in
       the right column. Hidden while nothing does. Squad asks come first,
       grouped by Familiar, then routing asks, then your chats' prompts
       (spec-familiar-squad U2). -->
  <section
    v-if="items.length"
    class="flex max-h-[40%] shrink-0 flex-col overflow-hidden rounded-xl border border-warning/30 bg-default"
  >
    <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
      <UIcon
        name="i-lucide-circle-alert"
        class="size-4 text-warning"
      />
      <h2 class="flex-1 text-sm font-semibold text-highlighted">Needs you</h2>
      <span class="type-micro text-dimmed">{{ items.length }}</span>
    </div>
    <div class="flex flex-col gap-1 overflow-y-auto px-1.5 pb-1.5">
      <!-- U2: one group per Familiar, oldest ask first -->
      <UCollapsible
        v-for="group in groups"
        :key="group.familiar.id"
        default-open
      >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          trailing-icon="i-lucide-chevron-down"
          class="group w-full gap-2 px-1.5"
          :ui="{ trailingIcon: 'ms-auto transition-transform group-data-[state=open]:rotate-180' }"
        >
          <FamiliarAvatar
            :look="squadLook(group.familiar)"
            expression="needs"
            :size="20"
          />
          <span class="text-sm font-medium text-highlighted">{{ group.familiar.name }}</span>
          <span class="type-micro text-dimmed">{{ group.asks.length }}</span>
        </UButton>
        <template #content>
          <div class="flex flex-col ps-7">
            <HubSquadAsk
              v-for="ask in group.asks"
              :key="ask.id"
              :ask="ask"
              :space-name="spaceName(ask.spaceId)"
            />
          </div>
        </template>
      </UCollapsible>

      <!-- Routing: the app asks, so no Familiar face -->
      <HubSquadAsk
        v-for="ask in routing"
        :key="ask.id"
        :ask="ask"
        :space-name="spaceName(ask.spaceId)"
      />

      <USeparator
        v-if="(groups.length || routing.length) && chats.length"
        class="my-1"
      />

      <!-- Your own chats' prompts -->
      <div
        v-for="item in chats"
        :key="item.id"
        class="flex flex-col"
      >
        <UButton
          color="neutral"
          variant="ghost"
          class="items-start gap-2.5 px-1.5 py-1.5 text-start font-normal"
          @click="openItem(item)"
        >
          <span
            class="flex size-6 shrink-0 items-center justify-center rounded-md bg-elevated text-warning"
          >
            <UIcon
              :name="attentionIcon(item.kind)"
              class="size-3.5"
            />
          </span>
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="line-clamp-2 text-sm text-default">{{ item.label }}</span>
            <span class="truncate text-xs text-muted">
              {{ [spaceName(item.spaceId), item.context, timeAgo(item.createdAt)].join(' · ') }}
            </span>
          </span>
        </UButton>
        <!-- H36: answered here; questions and plan reviews open their space. -->
        <div
          v-if="item.actions.length"
          class="flex gap-1.5 ps-10 pb-1.5"
        >
          <UButton
            v-if="item.actions.includes('allow')"
            icon="i-lucide-check"
            label="Allow"
            size="xs"
            color="primary"
            variant="soft"
            :loading="deciding.has(item.id)"
            @click="decide(item, true)"
          />
          <UButton
            v-if="item.actions.includes('deny')"
            icon="i-lucide-x"
            label="Deny"
            size="xs"
            color="neutral"
            variant="soft"
            :disabled="deciding.has(item.id)"
            @click="decide(item, false)"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { attentionIcon, useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { toolResumeText } from '@renderer/components/chat/permissionCard'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import HubSquadAsk from './HubSquadAsk.vue'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'
import type { SquadFamiliarRef } from '@shared/familiar/squad'
import type { SquadAskView } from '@shared/familiar/squadThread'

const props = defineProps<{ items: NeedsYouItem[] }>()

const strip = useSpacesStrip()
const chat = useChatStore()
const layoutStore = useLayoutStore()
const threads = useSquadThreads()

function spaceName(id: string | null): string {
  return strip.registry.entries.value.find((e) => e.id === id)?.name ?? 'This space'
}

const asks = computed(() =>
  props.items.flatMap((i) => (i.target.kind === 'squad' ? [i.target.ask] : []))
)

/** U2: a group per Familiar, in the strip's order; asks oldest first (the list's order). */
const groups = computed(() => {
  const byFamiliar = new Map<string, { familiar: SquadFamiliarRef; asks: SquadAskView[] }>()
  for (const ask of asks.value) {
    if (!ask.familiar) continue
    const group = byFamiliar.get(ask.familiar.id) ?? { familiar: ask.familiar, asks: [] }
    group.asks.push(ask)
    byFamiliar.set(ask.familiar.id, group)
  }
  const order = threads.roster.value.map((f) => f.id)
  const rank = (id: string): number => {
    const i = order.indexOf(id)
    return i === -1 ? order.length : i
  }
  return [...byFamiliar.values()].sort((a, b) => rank(a.familiar.id) - rank(b.familiar.id))
})

/** The app's own routing asks. */
const routing = computed(() => asks.value.filter((a) => !a.familiar))

const chats = computed(() => props.items.filter((i) => i.target.kind === 'conversation'))

/** A chat's card is answered in its space. */
async function openItem(item: NeedsYouItem): Promise<void> {
  const target = item.target
  if (target.kind !== 'conversation') return
  // enterSpace reports its own failures.
  if (!(await strip.enterSpace(item.spaceId))) return
  try {
    await layoutStore.openConversationPanel(target.conversationId)
  } catch (err) {
    notifyError({ title: "Couldn't open the conversation", error: err })
  }
}

/** Chat prompts being answered. */
const deciding = reactive(new Set<string>())

/**
 * Allow or deny in place (H36), through the same handler as the chat's
 * permission card. Answering drops the item, so the tile dot, the logo cycle
 * and the strip order clear with it.
 */
async function decide(item: NeedsYouItem, allow: boolean): Promise<void> {
  const target = item.target
  if (target.kind !== 'conversation') return
  const open = {
    label: 'Open chat',
    icon: 'i-lucide-message-square',
    onClick: () => openItem(item)
  }
  deciding.add(item.id)
  try {
    const delivery = await chat.decidePermission(target.conversationId, item.id, allow)
    if (delivery === 'resume') {
      // The agent stopped waiting: the card's own replay turn, left in the
      // chat's composer to send from there.
      chat.setDraftFor(target.conversationId, toolResumeText(target.toolName, allow))
      notifyError({
        title: 'The agent had stopped waiting',
        description: `Its ${target.toolName} call timed out before your answer. The chat's composer holds a note telling it; open the chat to send it.`,
        icon: 'i-lucide-clock-alert',
        actions: [open]
      })
    } else if (delivery === 'lost') {
      notifyError({
        title: `Couldn't ${allow ? 'allow' : 'deny'} ${target.toolName}`,
        description: "The agent's session has ended. Open the chat to start it again.",
        actions: [open]
      })
    }
  } finally {
    deciding.delete(item.id)
  }
}
</script>
