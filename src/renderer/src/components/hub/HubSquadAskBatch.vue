<template>
  <!-- Collapsible batch of >= 2 open asks sharing (familiar, jobId, kind, subKind)
       (spec-squad-hardening §4.2, SH8). Collapsed shows summary + bulk actions;
       expanded reveals per-item checkboxes for selective approval. -->
  <div
    class="my-0.5 flex flex-col rounded-lg border border-default/60 bg-elevated/30 px-1.5 py-1.5"
  >
    <UCollapsible v-model:open="open">
      <UButton
        color="neutral"
        variant="ghost"
        class="group w-full items-start gap-2 px-1 py-0.5 text-start font-normal"
      >
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex items-center gap-1.5">
            <span class="line-clamp-2 text-sm text-default">{{ summary }}</span>
            <UBadge
              :label="String(asks.length)"
              color="warning"
              variant="soft"
              size="xs"
              class="shrink-0 tabular-nums"
            />
          </span>
          <span class="truncate text-xs text-muted">{{ context }}</span>
        </span>
        <UIcon
          name="i-lucide-chevron-down"
          class="mt-0.5 size-3.5 shrink-0 text-muted transition-transform group-data-[state=open]:rotate-180"
        />
      </UButton>

      <template #content>
        <div
          class="mt-1.5 flex max-h-52 flex-col gap-1 overflow-y-auto border-t border-default/60 pt-1.5 ps-1 pe-1"
        >
          <div
            v-for="item in asks"
            :key="item.id"
            class="flex flex-col gap-0.5"
          >
            <UCheckbox
              :model-value="!unselected.has(item.id)"
              :disabled="!!busy"
              size="sm"
              :label="askItemTargetLabel(item.ask)"
              :ui="{ label: isMono ? 'font-mono text-xs break-all' : 'text-xs' }"
              @update:model-value="(v) => toggleItem(item.id, v)"
            />
            <p
              v-if="item.error"
              class="ps-6 text-xs text-error"
            >
              {{ item.error }}
            </p>
          </div>
        </div>
      </template>
    </UCollapsible>

    <p
      v-if="!open && errorCount > 0"
      class="px-1 pt-1 text-xs text-error"
    >
      {{ errorCount }} failed on last try — expand to inspect
    </p>

    <div class="mt-1.5 flex flex-wrap items-center gap-1.5 px-1">
      <UButton
        :icon="copy.doIcon"
        :label="open ? copy.doSelected(selectedIds.length) : copy.doAll(asks.length)"
        size="xs"
        :color="copy.doColor"
        variant="soft"
        :loading="busy === 'do'"
        :disabled="!!busy || (open && selectedIds.length === 0)"
        @click="runBulk('do')"
      />
      <UButton
        v-if="open && unselectedIds.length > 0 && selectedIds.length > 0"
        :label="copy.dismissUnselected"
        size="xs"
        color="neutral"
        variant="soft"
        :loading="busy === 'dismiss-unselected'"
        :disabled="!!busy"
        @click="runBulk('dismiss-unselected')"
      />
      <UButton
        :label="copy.dismissAll"
        size="xs"
        color="neutral"
        variant="ghost"
        :loading="busy === 'dismiss'"
        :disabled="!!busy"
        @click="runBulk('dismiss')"
      />
      <UTooltip
        v-if="job?.chatId && asks[0]?.spaceId"
        text="Open job chat"
      >
        <UButton
          icon="i-lucide-message-square"
          aria-label="Open job chat"
          size="xs"
          color="neutral"
          variant="ghost"
          class="ms-auto"
          @click="openJob"
        />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import type { SquadAsk } from '@shared/familiar/squad'
import { askItemTargetLabel, batchActionCopy, batchSummary } from '@shared/familiar/squadAskBatch'
import type { SquadAskView } from '@shared/familiar/squadThread'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

const props = defineProps<{
  askKind: SquadAsk['kind']
  subKind: string
  asks: SquadAskView[]
  spaceName: string
}>()

const squad = useSquadStatusStore()
const threads = useSquadThreads()

const open = ref(false)
/** Unchecked ask ids when expanded; all items start checked by default. */
const unselected = reactive(new Set<string>())
const busy = ref<'do' | 'dismiss' | 'dismiss-unselected' | null>(null)

const summary = computed(() => batchSummary(props.askKind, props.subKind, props.asks.length))
const copy = computed(() => batchActionCopy(props.askKind, props.subKind))
const job = computed(() => props.asks[0]?.job ?? null)
const oldestAt = computed(() => Math.min(...props.asks.map((a) => a.createdAt)))
const context = computed(() =>
  [props.spaceName, job.value?.title, timeAgo(oldestAt.value)].filter(Boolean).join(' · ')
)
const isMono = computed(() => props.askKind === 'delete')
const allIds = computed(() => props.asks.map((a) => a.id))
const selectedIds = computed(() => props.asks.filter((a) => !unselected.has(a.id)).map((a) => a.id))
const unselectedIds = computed(() =>
  props.asks.filter((a) => unselected.has(a.id)).map((a) => a.id)
)
const errorCount = computed(() => props.asks.filter((a) => a.error).length)

function toggleItem(id: string, checked: boolean | 'indeterminate'): void {
  if (checked === true) unselected.delete(id)
  else unselected.add(id)
}

function openJob(): Promise<void> | undefined {
  const spaceId = props.asks[0]?.spaceId
  if (!job.value?.chatId || !spaceId) return
  return threads.openJobChat(spaceId, job.value.chatId)
}

async function runBulk(mode: 'do' | 'dismiss' | 'dismiss-unselected'): Promise<void> {
  const ids =
    mode === 'do'
      ? open.value
        ? selectedIds.value
        : allIds.value
      : mode === 'dismiss-unselected'
        ? unselectedIds.value
        : allIds.value
  if (!ids.length) return
  busy.value = mode
  try {
    const res = await squad.actOnAsks(ids, mode === 'do' ? 'do' : 'dismiss')
    for (const id of res.succeeded) unselected.delete(id)
    if (res.failed.length > 0) {
      open.value = true
      notifyError({
        title: res.succeeded.length
          ? `${res.failed.length} of ${ids.length} failed`
          : "Couldn't complete that",
        description: res.failed[0].error
      })
    }
  } catch (error) {
    notifyError({ title: "Couldn't complete that", error })
  } finally {
    busy.value = null
  }
}
</script>
