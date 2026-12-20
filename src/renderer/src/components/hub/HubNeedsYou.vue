<template>
  <!-- What waits on you in every live space (spec-hub H7), above Familiar in
       the right column. Hidden while nothing does. Squad asks come first,
       grouped by Familiar, then routing asks, then your chats' prompts
       (spec-familiar-squad U2). -->
  <section
    v-if="items.length"
    class="fx-card flex max-h-[40%] shrink-0 flex-col overflow-hidden rounded-xl border border-warning/30 bg-default"
  >
    <div class="flex items-center gap-2 px-3 pt-2.5 pb-1">
      <UIcon
        name="i-tabler-alert-circle"
        class="size-4 text-warning"
      />
      <h2 class="flex-1 type-panel-title text-highlighted">Needs you</h2>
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
          trailing-icon="i-tabler-chevron-down"
          class="group w-full gap-2 px-1.5"
          :ui="{ trailingIcon: 'ms-auto transition-transform group-data-[state=open]:rotate-180' }"
        >
          <FamiliarAvatar
            :look="squadLook(group.familiar)"
            expression="needs"
            :size="20"
          />
          <span class="type-item-title text-highlighted">{{ group.familiar.name }}</span>
          <span class="type-micro text-dimmed">{{ group.asks.length }}</span>
        </UButton>
        <template #content>
          <div class="flex flex-col ps-7">
            <template
              v-for="entry in group.entries"
              :key="entry.kind === 'batch' ? entry.key : entry.item.id"
            >
              <HubSquadAskBatch
                v-if="entry.kind === 'batch'"
                :ask-kind="entry.askKind"
                :sub-kind="entry.subKind"
                :asks="entry.items"
                :space-name="spaceName(entry.items[0].spaceId)"
              />
              <HubSquadAsk
                v-else
                :ask="entry.item"
                :space-name="spaceName(entry.item.spaceId)"
              />
            </template>
          </div>
        </template>
      </UCollapsible>

      <!-- Routing: the app asks, so no Familiar face; collapse per space when > 3 arrive -->
      <template
        v-for="entry in routingEntries"
        :key="entry.kind === 'group' ? `route:${entry.spaceId}` : entry.ask.id"
      >
        <UCollapsible
          v-if="entry.kind === 'group'"
          class="my-0.5 rounded-lg border border-default/60 bg-elevated/30 px-1.5 py-1"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="xs"
            trailing-icon="i-tabler-chevron-down"
            class="group w-full gap-2 px-1"
            :ui="{
              trailingIcon: 'ms-auto transition-transform group-data-[state=open]:rotate-180'
            }"
          >
            <UIcon
              name="i-tabler-layout-board-split"
              class="size-3.5 shrink-0 text-warning"
            />
            <span class="truncate text-sm text-default">
              Pick a Familiar for {{ entry.asks.length }} cards · {{ spaceName(entry.spaceId) }}
            </span>
            <UBadge
              :label="String(entry.asks.length)"
              color="warning"
              variant="soft"
              size="xs"
              class="shrink-0 tabular-nums"
            />
          </UButton>
          <template #content>
            <div class="flex flex-col border-t border-default/60 pt-1">
              <HubSquadAsk
                v-for="ask in entry.asks"
                :key="ask.id"
                :ask="ask"
                :space-name="spaceName(ask.spaceId)"
              />
            </div>
          </template>
        </UCollapsible>
        <HubSquadAsk
          v-else
          :ask="entry.ask"
          :space-name="spaceName(entry.ask.spaceId)"
        />
      </template>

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
            icon="i-tabler-check"
            label="Allow"
            size="xs"
            color="primary"
            variant="soft"
            :loading="deciding.has(item.id)"
            @click="decide(item, true)"
          />
          <UButton
            v-if="item.actions.includes('deny')"
            icon="i-tabler-x"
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
import HubSquadAskBatch from './HubSquadAskBatch.vue'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'
import type { SquadFamiliarRef } from '@shared/familiar/squad'
import { groupAsks, type GroupedAskEntry } from '@shared/familiar/squadAskBatch'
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

/** U2 + SH8: a group per Familiar, with >= 2 matching asks collapsed into batch cards. */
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
  return [...byFamiliar.values()]
    .sort((a, b) => rank(a.familiar.id) - rank(b.familiar.id))
    .map((group) => ({
      ...group,
      entries: groupAsks(group.asks, (a) => ({
        familiar: a.familiar?.id ?? null,
        ask: a.ask,
        jobState: a.job?.state ?? null
      })) as GroupedAskEntry<SquadAskView>[]
    }))
})

/** The app's own routing asks. */
const routing = computed(() => asks.value.filter((a) => !a.familiar))

/** Collapse >= 2 route asks in the same space when > 3 routing asks arrive together (SH8). */
const routingEntries = computed(() => {
  const list = routing.value
  if (list.length <= 3) return list.map((ask) => ({ kind: 'single' as const, ask }))
  const bySpace = new Map<string, SquadAskView[]>()
  const order: string[] = []
  for (const ask of list) {
    const key = ask.spaceId ?? ''
    let bucket = bySpace.get(key)
    if (!bucket) {
      bucket = []
      bySpace.set(key, bucket)
      order.push(key)
    }
    bucket.push(ask)
  }
  const out: (
    | { kind: 'single'; ask: SquadAskView }
    | { kind: 'group'; spaceId: string | null; asks: SquadAskView[] }
  )[] = []
  for (const key of order) {
    const bucket = bySpace.get(key)!
    if (bucket.length >= 2) {
      out.push({ kind: 'group', spaceId: bucket[0].spaceId, asks: bucket })
    } else {
      out.push({ kind: 'single', ask: bucket[0] })
    }
  }
  return out
})

const chats = computed(() => props.items.filter((i) => i.target.kind === 'conversation'))

/** A chat's card is answered in its space. */
async function openItem(item: NeedsYouItem): Promise<void> {
  const target = item.target
  if (target.kind !== 'conversation') return
  // enterSpace reports its own failures.
  if (!(await strip.enterSpace(item.spaceId))) return
  try {
    await layoutStore.openConversationPanel(target.conversationId, { spaceId: item.spaceId })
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
    icon: 'i-tabler-message',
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
        icon: 'i-tabler-clock-exclamation',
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
