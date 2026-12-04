<template>
  <!-- A planning card's proposal, for the owner's OK (spec-spec-to-ship K41,
       K44): the Needs-you `plan` ask and the inline chat card both render it. -->
  <div class="flex flex-col gap-2">
    <div
      v-if="!view"
      class="flex items-center gap-2 text-xs text-muted"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-3.5 animate-spin"
      />
      Reading the plan…
    </div>

    <template v-else-if="view.state === 'pending'">
      <div class="flex items-center gap-2">
        <UButton
          icon="i-lucide-book-open"
          :label="view.plan.title"
          size="xs"
          color="neutral"
          variant="link"
          class="min-w-0 px-0"
          :ui="{ label: 'truncate' }"
          aria-label="Open the plan section"
          @click="openRef(view.plan.anchor)"
        />
        <span class="shrink-0 text-xs text-muted">{{ cardCountLabel }}</span>
      </div>

      <ul class="flex flex-col gap-1">
        <li
          v-for="(card, i) in view.plan.cards"
          :key="i"
          class="flex items-center gap-2"
        >
          <UCheckbox
            v-model="ticked[i]"
            :disabled="!!busy"
            :aria-label="`Cut “${card.title}”`"
          />
          <span class="flex min-w-0 flex-1 flex-col">
            <span
              class="truncate text-sm"
              :class="ticked[i] ? 'text-default' : 'text-muted line-through'"
              >{{ i + 1 }}. {{ card.title }}</span
            >
            <span class="flex min-w-0 items-center gap-1.5 text-xs text-muted">
              <UButton
                :label="anchorLabel(card.specRef)"
                size="xs"
                color="neutral"
                variant="link"
                class="min-w-0 p-0 font-mono"
                :ui="{ label: 'truncate' }"
                @click="openRef(card.specRef)"
              />
              <span
                v-if="card.dependsOn.length"
                class="shrink-0"
                :class="waitsOnUnticked(i) ? 'text-warning' : ''"
                :title="
                  waitsOnUnticked(i)
                    ? 'Waits on a card you unticked; that wait is dropped'
                    : undefined
                "
                >after {{ card.dependsOn.map((d) => d + 1).join(', ') }}</span
              >
            </span>
          </span>
          <USelect
            v-model="lanes[i]"
            :items="LANE_ITEMS"
            size="xs"
            class="w-32 shrink-0"
            :disabled="!!busy || !ticked[i]"
            :aria-label="`Lane for “${card.title}”`"
          />
        </li>
      </ul>

      <template v-if="rejecting">
        <UTextarea
          v-model="note"
          autoresize
          :rows="2"
          :maxrows="8"
          size="sm"
          placeholder="Why not? The planning card gets this note."
          aria-label="Why the plan is rejected"
          autofocus
        />
        <div class="flex flex-wrap gap-1.5">
          <UButton
            icon="i-lucide-x"
            label="Reject plan"
            size="xs"
            color="error"
            variant="soft"
            :loading="busy === 'reject'"
            :disabled="!!busy || !note.trim()"
            @click="reject"
          />
          <UButton
            label="Cancel"
            size="xs"
            color="neutral"
            variant="ghost"
            :disabled="!!busy"
            @click="rejecting = false"
          />
        </div>
      </template>
      <div
        v-else
        class="flex flex-wrap gap-1.5"
      >
        <UButton
          icon="i-lucide-check"
          :label="approveLabel"
          size="xs"
          color="primary"
          variant="soft"
          :loading="busy === 'approve'"
          :disabled="!!busy || !tickedCount"
          @click="approve"
        />
        <UButton
          label="Reject…"
          size="xs"
          color="neutral"
          variant="ghost"
          :disabled="!!busy"
          @click="rejecting = true"
        />
      </div>
    </template>

    <p
      v-else
      class="flex items-center gap-1.5 text-xs text-muted"
    >
      <UIcon
        :name="ENDED[view.state].icon"
        class="size-3.5"
      />
      {{
        view.state === 'approved'
          ? `Approved: ${view.planned.length} card${view.planned.length === 1 ? '' : 's'} cut.`
          : ENDED[view.state].text
      }}
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PlanApprovalView, PlanLane, PlanTarget } from '@shared/plans'
import { parseSpecRef } from '@shared/wikiAnchors'
import { useIpcListener } from '@renderer/composables/useIpcListener'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<PlanTarget>()
const emit = defineEmits<{ answered: [] }>()

const LANE_ITEMS: Array<{ label: string; value: PlanLane }> = [
  { label: 'To Do', value: 'todo' },
  { label: 'Agent To Do', value: 'agent-todo' }
]

const ENDED = {
  approved: { icon: 'i-lucide-circle-check', text: '' },
  replaced: { icon: 'i-lucide-refresh-cw', text: 'A newer plan replaced this one.' },
  closed: { icon: 'i-lucide-circle-x', text: 'This plan was rejected or withdrawn.' }
} as const

const wikiPanel = useWikiPanel()
const strip = useSpacesStrip()

const view = ref<PlanApprovalView | null>(null)
const ticked = ref<boolean[]>([])
const lanes = ref<PlanLane[]>([])
const rejecting = ref(false)
const note = ref('')
const busy = ref<'approve' | 'reject' | null>(null)

const target = (): PlanTarget => ({
  taskId: props.taskId,
  planId: props.planId,
  ...(props.spaceId ? { spaceId: props.spaceId } : {})
})

async function load(): Promise<void> {
  try {
    const next = await window.api.planView(target())
    // Keep the owner's ticks and lanes when the same plan is read again.
    const prev = view.value
    view.value = next
    if (next.state === 'pending' && (prev?.state !== 'pending' || prev.plan.id !== next.plan.id)) {
      ticked.value = next.plan.cards.map(() => true)
      lanes.value = next.plan.cards.map((c) => c.lane)
    }
  } catch (error) {
    notifyError({
      title: "Couldn't read the plan",
      error,
      actions: [{ label: 'Retry', icon: 'i-lucide-rotate-ccw', onClick: load }]
    })
  }
}

watch(() => [props.taskId, props.planId, props.spaceId], load, { immediate: true })
// Another surface (the chat card, Needs you, the board) may answer it.
useIpcListener(window.api.onKanbanChanged, () => {
  if (!busy.value) void load()
})

const tickedCount = computed(() => ticked.value.filter(Boolean).length)
const cardCountLabel = computed(() => {
  const n = view.value?.state === 'pending' ? view.value.plan.cards.length : 0
  return `${n} card${n === 1 ? '' : 's'} proposed`
})
const approveLabel = computed(() =>
  tickedCount.value === 1 ? 'Approve 1 card' : `Approve ${tickedCount.value} cards`
)

function waitsOnUnticked(i: number): boolean {
  if (view.value?.state !== 'pending' || !ticked.value[i]) return false
  return view.value.plan.cards[i].dependsOn.some((d) => !ticked.value[d])
}

/** The card's anchor, without the doc when it is the plan's own spec. */
function anchorLabel(specRef: string): string {
  const ref = parseSpecRef(specRef)
  const spec = view.value?.state === 'pending' ? view.value.plan.spec : null
  if (!ref || ref.doc !== spec) return specRef
  return `#${ref.kind === 'block' ? '^' : ''}${ref.id}`
}

async function openRef(specRef: string): Promise<void> {
  // A Hub ask's plan lives in its space: open that first (enterSpace reports its own failures).
  if (props.spaceId && !(await strip.enterSpace(props.spaceId))) return
  wikiPanel.openSpecRef(specRef)
}

async function answer(kind: 'approve' | 'reject', fn: () => Promise<unknown>): Promise<void> {
  busy.value = kind
  try {
    await fn()
    rejecting.value = false
    emit('answered')
  } catch (error) {
    notifyError({
      title: kind === 'approve' ? "Couldn't cut the plan's cards" : "Couldn't reject the plan",
      error,
      actions: [
        {
          label: 'Retry',
          icon: 'i-lucide-rotate-ccw',
          onClick: () => (kind === 'approve' ? approve() : reject())
        }
      ]
    })
  } finally {
    busy.value = null
    await load()
  }
}

function approve(): Promise<void> {
  const picks = ticked.value.flatMap((on, index) =>
    on ? [{ index, lane: lanes.value[index] }] : []
  )
  return answer('approve', () => window.api.planApprove({ ...target(), picks }))
}

function reject(): Promise<void> {
  return answer('reject', () => window.api.planReject({ ...target(), note: note.value }))
}
</script>
