<template>
  <FamiliarMessage
    :id="card.id"
    :text="proposalVoice(proposal, targetLabel)"
    :note="plainPreview(why)"
    :at="latest.at"
    :ask="pending"
    :lead="lead"
    :expression="pending ? 'needs' : proposal.status === 'applied' ? 'done' : 'idle'"
    :quiet="!pending"
  >
    <!-- What it changes: in view while it waits on you, under Details once decided -->
    <template #[changesSlot]>
      <FamiliarMarkdown
        v-if="why && changesSlot === 'details'"
        :text="why"
        class="chat-markdown chat-markdown-compact break-words"
      />

      <!-- A recurring request (spec-familiar-p3 P4): what each fire asks, and when -->
      <div
        v-if="proposal.after.job"
        class="flex flex-col gap-1"
      >
        <FamiliarMarkdown
          :text="proposal.after.job.text"
          class="chat-markdown chat-markdown-compact break-words"
        />
        <p class="type-supporting text-muted">
          {{ cadence }}
        </p>
      </div>

      <!-- A chat agent's one-off request (spec-familiar-p3 P4): what it asks, and when it starts -->
      <div
        v-if="proposal.after.deferred"
        class="flex flex-col gap-1"
      >
        <FamiliarMarkdown
          :text="proposal.after.deferred.text"
          class="chat-markdown chat-markdown-compact break-words"
        />
        <p class="type-supporting text-muted">
          Starts {{ describeSlot(proposal.after.deferred.at) }} · {{ proposal.after.deferred.zone }}
        </p>
      </div>

      <!-- Value changes, in KleronSettingsWidget's row pattern -->
      <div
        v-if="rows.length"
        class="flex flex-col gap-0.5"
      >
        <div
          v-for="row in rows"
          :key="row.key"
          class="flex items-center gap-1.5 py-0.5"
        >
          <span class="type-supporting min-w-0 truncate text-default">{{ row.label }}</span>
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
            <FamiliarMarkdown
              :text="proposal.before.instructions || '_None._'"
              class="chat-markdown max-h-64 overflow-auto rounded-md bg-elevated p-2 text-sm text-muted break-words"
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
    </template>

    <!-- The supervisor's full reason, once the preview isn't enough -->
    <template
      v-if="pending && why"
      #details
    >
      <FamiliarMarkdown
        :text="why"
        class="chat-markdown chat-markdown-compact break-words"
      />
    </template>

    <template
      v-if="pending && proposal.after.instructions === undefined"
      #actions
    >
      <UButton
        label="Approve"
        icon="i-lucide-check"
        variant="soft"
        v-bind="REPLY_BUTTON"
        :loading="busy"
        @click="decide('approve')"
      />
      <UButton
        label="Reject"
        icon="i-lucide-x"
        color="neutral"
        variant="outline"
        v-bind="REPLY_BUTTON"
        :disabled="busy"
        @click="decide('reject')"
      />
    </template>
  </FamiliarMessage>
</template>

<script setup lang="ts">
/**
 * A lasting edit steering proposed (spec-familiar-summary S11, §4.6), as
 * Familiar asking for it: what it changes before and after, in view with
 * Approve / Reject while it waits and under Tell me more once decided. Value
 * changes use KleronSettingsWidget's row pattern; new instructions use
 * ChatPlanCard, whose Approve / Reject decide the whole proposal; a new
 * recurring request shows what it asks and when.
 */
import { computed } from 'vue'
import type { ActionClass, FamiliarFeedCard, FamiliarProposal } from '@shared/familiar/types'
import { proposalRows } from '@shared/familiar/proposals'
import { describeCadence, describeSlot } from '@shared/familiar/wallClock'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import ChatPlanCard from '@renderer/components/chat/ChatPlanCard.vue'
import FamiliarMessage from './FamiliarMessage.vue'
import { proposalVoice } from './familiarVoice'
import { ACTION_CLASS_META, COLLAPSE_BUTTON_UI, plainPreview, REPLY_BUTTON } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

const props = defineProps<{
  card: FamiliarFeedCard & { proposal: FamiliarProposal }
  /** First of a run of Familiar's messages. */
  lead?: boolean
}>()

const PLAN_STATUS: Record<FamiliarProposal['status'], 'pending' | 'approved' | 'rejected'> = {
  pending: 'pending',
  applied: 'approved',
  rejected: 'rejected',
  expired: 'rejected'
}

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { accessName } = useFamiliarLabels()

const proposal = computed(() => props.card.proposal)
const pending = computed(() => proposal.value.status === 'pending')
const latest = computed(() => props.card.updates[props.card.updates.length - 1])
/** The supervisor's reason, from the update that proposed it. */
// The supervisor's why, or the host's (a chat agent's schedule, an MCP trust ask).
const why = computed(() => props.card.updates.find((u) => u.author !== 'owner' && u.body)?.body)
const busy = computed(() => actions.isBusy(props.card.id))
const changesSlot = computed(() => (pending.value ? 'default' : 'details'))

const rows = computed(() =>
  proposalRows(proposal.value.before, proposal.value.after).map((row) =>
    row.key.startsWith('tier:')
      ? { ...row, label: `${ACTION_CLASS_META[row.key.slice(5) as ActionClass].label} tier` }
      : row
  )
)

const targetLabel = computed(() => {
  const { target } = proposal.value
  const access = props.card.accessId ? accessName(props.card.accessId) : target.id
  if (target.kind === 'policy') return `${access} · policy`
  if (target.kind === 'directive') {
    return familiar.directives.find((d) => d.id === target.id)?.name ?? access
  }
  const job = familiar.directives
    .filter((d) => d.accessId === props.card.accessId)
    .flatMap((d) => d.schedule?.jobs ?? [])
    .find((j) => j.id === target.id)
  if (job?.kind === 'request') return `${access} · scheduled request`
  return `${access} · upkeep ${job?.templateId ?? target.id}`
})

/** A new recurring request's cadence, with its zone. */
const cadence = computed(() => {
  const { job, zone } = proposal.value.after
  if (!job) return ''
  const when = describeCadence(job.weekdays, job.times)
  return zone ? `${when} · ${zone}` : when
})

function decide(decision: 'approve' | 'reject'): void {
  // Reports its own failures.
  void actions.decideProposal(props.card, decision)
}
</script>
