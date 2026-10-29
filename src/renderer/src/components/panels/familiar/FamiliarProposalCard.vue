<template>
  <UCard
    variant="outline"
    :ui="pending ? PENDING_UI : CARD_UI"
  >
    <div class="flex items-start gap-2">
      <UIcon
        name="i-lucide-scale"
        :class="['size-4 shrink-0 mt-0.5', STATUS_META[proposal.status].iconClass]"
      />
      <div class="min-w-0 flex-1 space-y-2">
        <div class="space-y-1">
          <p class="type-item-title text-highlighted break-words">{{ latest.headline }}</p>
          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              :label="STATUS_META[proposal.status].label"
              :color="STATUS_META[proposal.status].color"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="proposal.effect === 'loosen' ? 'Loosens limits' : 'Tightens limits'"
              color="neutral"
              variant="outline"
              size="sm"
            />
            <span class="type-supporting text-muted truncate">{{ targetLabel }}</span>
            <span class="type-supporting text-dimmed">{{ timeAgo(latest.at) }}</span>
          </div>
        </div>

        <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
        <div
          v-if="why"
          class="chat-markdown text-sm text-default break-words"
          v-html="renderMarkdownPlain(why)"
        />

        <!-- Value changes, in KleronSettingsWidget's row pattern -->
        <div
          v-if="rows.length"
          class="flex flex-col gap-0.5"
        >
          <div
            v-for="row in rows"
            :key="row.key"
            class="flex items-center gap-1.5 px-1 py-0.5"
          >
            <UIcon
              name="i-lucide-settings-2"
              class="size-3.5 shrink-0 text-muted"
            />
            <span class="type-item-title min-w-0 truncate text-default">{{ row.label }}</span>
            <UBadge
              :label="row.before"
              color="neutral"
              variant="outline"
              size="sm"
              class="ml-auto max-w-48 shrink-0 truncate font-mono"
            />
            <UIcon
              name="i-lucide-arrow-right"
              class="size-3.5 shrink-0 text-dimmed"
            />
            <UBadge
              :label="row.after"
              color="neutral"
              variant="subtle"
              size="sm"
              class="max-w-48 shrink-0 truncate font-mono"
            />
          </div>
        </div>

        <!-- New instructions decide through the plan card's own Approve / Reject -->
        <template v-if="proposal.after.instructions !== undefined">
          <ChatPlanCard
            :content="proposal.after.instructions || '_No instructions._'"
            :status="PLAN_STATUS[proposal.status]"
            :disabled="busy"
            :openable="false"
            title="New instructions"
            @approve="decide('approve')"
            @reject="decide('reject')"
          />
          <UCollapsible class="space-y-1.5">
            <UButton
              label="Current instructions"
              color="neutral"
              variant="link"
              size="xs"
              trailing-icon="i-lucide-chevron-down"
              class="group px-0"
              :ui="COLLAPSE_BUTTON_UI"
            />
            <template #content>
              <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
              <div
                class="chat-markdown max-h-64 overflow-auto rounded-md bg-elevated p-2 text-sm text-muted break-words"
                v-html="renderMarkdownPlain(proposal.before.instructions || '_None._')"
              />
            </template>
          </UCollapsible>
        </template>

        <p
          v-if="pending && latest.next"
          class="type-supporting text-muted"
        >
          {{ latest.next }}
        </p>
      </div>
    </div>

    <template
      v-if="pending && proposal.after.instructions === undefined"
      #footer
    >
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          label="Approve"
          icon="i-lucide-check"
          color="primary"
          variant="soft"
          size="sm"
          :loading="busy"
          @click="decide('approve')"
        />
        <UButton
          label="Reject"
          icon="i-lucide-x"
          color="neutral"
          variant="soft"
          size="sm"
          :disabled="busy"
          @click="decide('reject')"
        />
      </div>
    </template>
  </UCard>
</template>

<script setup lang="ts">
/**
 * A lasting edit steering proposed (spec-familiar-summary S11, §4.6): what it
 * changes before and after, and Approve / Reject while it waits. Value changes
 * use KleronSettingsWidget's row pattern; new instructions use ChatPlanCard,
 * whose Approve / Reject decide the whole proposal.
 */
import { computed } from 'vue'
import type { ActionClass, FamiliarFeedCard, FamiliarProposal } from '@shared/familiar/types'
import { proposalRows } from '@shared/familiar/proposals'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { timeAgo } from '@renderer/utils/timeAgo'
import { renderMarkdownPlain } from '@renderer/utils/markdown'
import ChatPlanCard from '@renderer/components/chat/ChatPlanCard.vue'
import { ACTION_CLASS_META, type BadgeColor } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

const props = defineProps<{
  card: FamiliarFeedCard & { proposal: FamiliarProposal }
}>()

const CARD_UI = { body: 'p-3 sm:p-3', footer: 'px-3 py-2 sm:px-3' }
const PENDING_UI = { ...CARD_UI, root: 'ring-warning/40 bg-warning/5 divide-default' }
const COLLAPSE_BUTTON_UI = {
  trailingIcon: 'group-data-[state=open]:rotate-180 transition-transform duration-200'
}

const STATUS_META: Record<
  FamiliarProposal['status'],
  { label: string; color: BadgeColor; iconClass: string }
> = {
  pending: { label: 'Waiting for you', color: 'warning', iconClass: 'text-warning' },
  applied: { label: 'Applied', color: 'success', iconClass: 'text-success' },
  rejected: { label: 'Rejected', color: 'neutral', iconClass: 'text-muted' },
  expired: { label: 'Expired', color: 'neutral', iconClass: 'text-muted' }
}

const PLAN_STATUS: Record<FamiliarProposal['status'], 'pending' | 'approved' | 'rejected'> = {
  pending: 'pending',
  applied: 'approved',
  rejected: 'rejected',
  expired: 'rejected'
}

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { mandateName } = useFamiliarLabels()

const proposal = computed(() => props.card.proposal)
const pending = computed(() => proposal.value.status === 'pending')
const latest = computed(() => props.card.updates[props.card.updates.length - 1])
/** The supervisor's reason, from the update that proposed it. */
const why = computed(() => props.card.updates.find((u) => u.author === 'supervisor')?.body)
const busy = computed(() => actions.isBusy(props.card.id))

const rows = computed(() =>
  proposalRows(proposal.value.before, proposal.value.after).map((row) =>
    row.key.startsWith('tier:')
      ? { ...row, label: `${ACTION_CLASS_META[row.key.slice(5) as ActionClass].label} tier` }
      : row
  )
)

const targetLabel = computed(() => {
  const { target } = proposal.value
  const mandate = props.card.mandateId ? mandateName(props.card.mandateId) : target.id
  if (target.kind === 'policy') return `${mandate} · policy`
  if (target.kind === 'mandate') return mandate
  const job = familiar.mandates
    .find((m) => m.id === props.card.mandateId)
    ?.schedule?.jobs.find((j) => j.id === target.id)
  return `${mandate} · upkeep ${job?.templateId ?? target.id}`
})

function decide(decision: 'approve' | 'reject'): void {
  // Reports its own failures.
  void actions.decideProposal(props.card, decision)
}
</script>
