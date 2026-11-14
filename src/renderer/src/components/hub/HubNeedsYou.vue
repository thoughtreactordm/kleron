<template>
  <!-- What waits on you (spec-hub H7), above Familiar in the right column.
       Hidden while nothing does. -->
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
      <UButton
        v-for="item in items"
        :key="item.id"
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
    </div>
  </section>
</template>

<script setup lang="ts">
import type { NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { attentionIcon, useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

defineProps<{ items: NeedsYouItem[] }>()

const strip = useSpacesStrip()
const familiar = useFamiliarStore()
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
</script>
