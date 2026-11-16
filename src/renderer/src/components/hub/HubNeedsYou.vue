<template>
  <!-- What waits on you in every live space (spec-hub H7), above Familiar in
       the right column. Hidden while nothing does. -->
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
    <div class="flex flex-col overflow-y-auto px-1.5 pb-1.5">
      <div
        v-for="item in items"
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
            :loading="isBusy(item)"
            @click="decide(item, true)"
          />
          <UButton
            v-if="item.actions.includes('deny')"
            icon="i-lucide-x"
            label="Deny"
            size="xs"
            color="neutral"
            variant="soft"
            :disabled="isBusy(item)"
            @click="decide(item, false)"
          />
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { reactive } from 'vue'
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { attentionIcon, useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { toolResumeText } from '@renderer/components/chat/permissionCard'
import { useChatStore } from '@renderer/stores/chat'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

defineProps<{ items: NeedsYouItem[] }>()

const strip = useSpacesStrip()
const chat = useChatStore()
const familiar = useFamiliarStore()
const familiarActions = useFamiliarActions()
const layoutStore = useLayoutStore()

function spaceName(id: string): string {
  return strip.registry.entries.value.find((e) => e.id === id)?.name ?? 'This space'
}

/** A chat's card is answered in its space; an approval in the feed right below. */
async function openItem(item: NeedsYouItem): Promise<void> {
  const target = item.target
  if (target.kind === 'familiar') {
    familiar.showRequest(target.cardId)
    return
  }
  // enterSpace reports its own failures.
  if (!(await strip.enterSpace(item.spaceId))) return
  try {
    await layoutStore.openConversationPanel(target.conversationId)
  } catch (err) {
    notifyError({ title: "Couldn't open the conversation", error: err })
  }
}

/** Chat prompts being answered; approvals track theirs in `familiarActions`. */
const deciding = reactive(new Set<string>())

function isBusy(item: NeedsYouItem): boolean {
  return item.target.kind === 'familiar'
    ? familiarActions.isBusy(`approval:${item.id}`)
    : deciding.has(item.id)
}

/**
 * Allow or deny in place (H36), through the same handlers as the chat's
 * permission card and Familiar's approval card. Answering drops the item, so
 * the tile dot, the logo cycle and the strip order clear with it.
 */
async function decide(item: NeedsYouItem, allow: boolean): Promise<void> {
  const target = item.target
  if (target.kind === 'familiar') {
    // Reports its own failures.
    await (allow ? familiarActions.approve(target.approval) : familiarActions.deny(target.approval))
    return
  }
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
