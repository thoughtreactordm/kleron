<template>
  <section
    v-if="entries.length"
    class="space-y-2"
  >
    <div class="flex items-center gap-2">
      <p class="type-section-label text-muted flex-1">Chains</p>
      <UButton
        label="Assign workstream"
        icon="i-lucide-plus"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="actions.assignWorkstream()"
      />
    </div>

    <UCard
      v-for="{ ownership, chain, workstream, rows, status } in entries"
      :key="ownership.id"
      variant="outline"
      :ui="CARD_UI"
    >
      <template #header>
        <div class="flex flex-wrap items-center gap-2">
          <UBadge
            :label="ownership.workstream"
            :color="workstreamBadgeColor(workstream?.color)"
            variant="subtle"
            class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium"
          />
          <span class="type-item-title text-highlighted truncate min-w-0">
            {{ workstream?.name ?? ownership.workstream }}
          </span>
          <span
            v-if="chain"
            class="type-supporting text-muted shrink-0"
          >
            Episode {{ episodeNumber(chain, familiar.chains) }}
          </span>
          <UBadge
            v-if="chain"
            :label="chainBadge(chain).label"
            :icon="chainBadge(chain).icon"
            :color="chainBadge(chain).color"
            variant="subtle"
            size="sm"
          />
          <UBadge
            v-if="ownership.status === 'released'"
            label="Released"
            color="neutral"
            variant="outline"
            size="sm"
          />
          <span class="flex-1" />
          <UTooltip
            v-if="chain"
            :text="
              ownership.capUsd
                ? `Paid spend counts toward the $${ownership.capUsd.toFixed(2)} cap`
                : 'What its runs cost'
            "
          >
            <span class="type-supporting tabular-nums text-muted">
              {{ formatCost(chainSpend(chain, familiar.runs)) }}
              <template v-if="ownership.capUsd"> / ${{ ownership.capUsd.toFixed(2) }}</template>
            </span>
          </UTooltip>
        </div>
        <p class="type-supporting text-muted truncate mt-1">
          <template v-if="chain">
            <span class="font-mono">{{ chain.phaseBranch }} → {{ chain.base.branch }}</span> ·
          </template>
          {{ mandateName(ownership.mandateId) }}
          <template v-if="ownership.runWindow !== 'any'">
            · {{ CHAIN_RUN_WINDOW_LABEL[ownership.runWindow] }}
          </template>
          <template v-if="filterLine(ownership)"> · {{ filterLine(ownership) }}</template>
        </p>
      </template>

      <p
        v-if="status"
        class="text-sm text-default break-words mb-2"
      >
        {{ status }}
      </p>

      <ol
        v-if="rows.length"
        class="space-y-0.5"
      >
        <li
          v-for="row in rows"
          :key="row.key"
        >
          <UButton
            color="neutral"
            variant="ghost"
            size="sm"
            block
            :ui="{ base: 'justify-start gap-2 px-1.5 py-1' }"
            :aria-label="
              row.runId ? `Open the run for ${row.title}` : `Open ${row.title} on the board`
            "
            @click="openRow(row, ownership)"
          >
            <UIcon
              :name="STEP_META[row.kind].icon"
              :class="['size-4 shrink-0', STEP_META[row.kind].color]"
            />
            <span
              v-if="row.ref"
              class="shrink-0 font-mono text-xs text-muted"
              >{{ row.ref }}</span
            >
            <span
              class="min-w-0 flex-1 truncate text-left"
              :class="
                row.kind === 'pending' || row.kind === 'human' || row.kind === 'coordinator'
                  ? 'text-muted'
                  : 'text-default'
              "
            >
              {{ row.title }}
            </span>
            <span
              class="shrink-0 type-supporting"
              :class="row.mono ? 'font-mono text-muted' : 'text-dimmed'"
            >
              {{ row.detail }}
            </span>
          </UButton>
        </li>
      </ol>
      <p
        v-else
        class="type-supporting text-dimmed"
      >
        No open cards match this workstream's filter.
      </p>

      <template #footer>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <UButton
            v-if="chain?.landing?.pr"
            :label="`Open PR #${chain.landing.pr.number}`"
            icon="i-lucide-git-pull-request"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="openPr(chain.landing.pr.url)"
          />
          <span class="flex-1" />
          <template v-if="chain && isLive(chain)">
            <UButton
              v-if="chain.pausedAt"
              label="Resume"
              icon="i-lucide-play"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="actions.isBusy(chainKey(chain))"
              @click="actions.resumeChain(chain)"
            />
            <UButton
              v-else
              label="Pause"
              icon="i-lucide-pause"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="actions.isBusy(chainKey(chain))"
              @click="actions.pauseChain(chain)"
            />
          </template>
          <UButton
            v-if="chain && chain.status !== 'landed' && chain.status !== 'stopped'"
            label="Stop"
            icon="i-lucide-square"
            color="error"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(chainKey(chain))"
            @click="actions.stopChain({ id: chainKey(chain), chain })"
          />
          <UButton
            v-if="ownership.status === 'active'"
            label="Release"
            icon="i-lucide-hand"
            color="neutral"
            variant="outline"
            size="xs"
            :loading="actions.isBusy(`ownership:${ownership.id}`)"
            @click="actions.releaseWorkstream(ownership)"
          />
        </div>
      </template>
    </UCard>
  </section>
</template>

<script setup lang="ts">
/**
 * The Runs tab's Chains section (spec-familiar-chains §4.8): each owned
 * workstream's latest episode, its steps (merged, current, failed, skipped),
 * its coordinator turns under the failure each decided about, the cards still to come and the ones left for you, its spend, and Pause,
 * Resume, Stop and Release. Clicking a step opens its run; a card with no run
 * opens on the board. The plan is main's `chainSelect`, re-read on every
 * `chains` or `runs` change and whenever the board's cards change.
 */
import { computed, ref, watch } from 'vue'
import type {
  Chain,
  ChainPlan,
  ChainPlanCard,
  ChainStatus,
  WorkstreamOwnership
} from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { chainKey, useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { useKanbanCardActions } from '@renderer/composables/useKanbanCardActions'
import { formatCost } from '@renderer/components/agents/runFormat'
import { workstreamBadgeColor } from '@renderer/utils/workstreamColor'
import { notifyError } from '@renderer/utils/notifyError'
import {
  CHAIN_FAILURE_LABEL,
  CHAIN_RUN_WINDOW_LABEL,
  chainBadge,
  chainSpend,
  episodeNumber
} from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-2 sm:p-2', footer: 'px-3 py-2 sm:px-3' }

/** A chain that still picks cards: Pause and Resume apply to it. */
const LIVE: ChainStatus[] = ['running', 'waiting']

/** Episodes whose steps are still being worked; the plan's pending cards follow their steps. */
const WORKING: ChainStatus[] = ['running', 'waiting', 'parked']

type StepKind =
  | 'merged'
  | 'current'
  | 'failed'
  | 'skipped'
  | 'landing'
  | 'coordinator'
  | 'pending'
  | 'blocked'
  | 'human'

const STEP_META: Record<StepKind, { icon: string; color: string }> = {
  merged: { icon: 'i-lucide-git-commit-horizontal', color: 'text-success' },
  current: { icon: 'i-lucide-loader-circle', color: 'text-primary' },
  failed: { icon: 'i-lucide-circle-x', color: 'text-error' },
  skipped: { icon: 'i-lucide-skip-forward', color: 'text-dimmed' },
  landing: { icon: 'i-lucide-git-pull-request', color: 'text-info' },
  coordinator: { icon: 'i-lucide-compass', color: 'text-warning' },
  pending: { icon: 'i-lucide-circle-dashed', color: 'text-dimmed' },
  blocked: { icon: 'i-lucide-octagon-pause', color: 'text-dimmed' },
  human: { icon: 'i-lucide-user', color: 'text-muted' }
}

interface StepRow {
  key: string
  kind: StepKind
  taskId?: string
  ref?: string
  title: string
  detail: string
  mono?: boolean
  runId?: string
}

const familiar = useFamiliarStore()
const kanban = useKanbanStore()
const actions = useFamiliarActions()
const { openInBoard } = useKanbanCardActions()
const { mandateName } = useFamiliarLabels()

const isLive = (chain: Chain): boolean => LIVE.includes(chain.status)

/**
 * Every active ownership, and a released one whose latest episode hasn't
 * ended yet (it finishes the step it's on). Newest first.
 */
const shown = computed(() =>
  familiar.ownerships.flatMap((ownership) => {
    const chain = familiar.chains.find((c) => c.ownershipId === ownership.id) ?? null
    const ended = !chain || chain.status === 'landed' || chain.status === 'stopped'
    return ownership.status !== 'active' && ended ? [] : [{ ownership, chain }]
  })
)

const entries = computed(() =>
  shown.value.map(({ ownership, chain }) => {
    const sameBoard = familiar.ownershipFor(ownership.workstream)?.id === ownership.id
    return {
      ownership,
      chain,
      workstream: sameBoard ? kanban.workstreamByTag(ownership.workstream) : undefined,
      rows: rowsFor(ownership, chain),
      status: statusLine(ownership, chain)
    }
  })
)

// ── Plans: main's chainSelect on each ownership's board ──────────────────────

const plans = ref<Record<string, ChainPlan>>({})
let planSeq = 0

async function loadPlans(): Promise<void> {
  const seq = ++planSeq
  const active = shown.value.filter((e) => e.ownership.status === 'active')
  // A failed read just leaves that ownership without pending rows until the next change.
  const read = await Promise.all(
    active.map(({ ownership }) =>
      familiar
        .planChain({ ownershipId: ownership.id })
        .then((plan) => [ownership.id, plan] as const)
        .catch(() => null)
    )
  )
  if (seq !== planSeq) return
  plans.value = Object.fromEntries(read.filter((r) => r !== null))
}

watch(
  () => [familiar.ownerships, familiar.chains, familiar.runs, kanban.allCards],
  () => void loadPlans(),
  { immediate: true }
)

// ── Rows ─────────────────────────────────────────────────────────────────────

/** A worked card as the open board names it; one on another project's board shows its id. */
function named(taskId: string): { ref?: string; title: string } {
  const card = kanban.cardByTaskId(taskId)
  return card ? { ref: card.workstreamId, title: card.title } : { title: taskId }
}

function planRow(card: ChainPlanCard, kind: StepKind, detail: string): StepRow {
  return {
    key: `${kind}:${card.taskId}`,
    kind,
    taskId: card.taskId,
    ref: card.ref,
    title: card.title,
    detail
  }
}

function rowsFor(ownership: WorkstreamOwnership, chain: Chain | null): StepRow[] {
  const plan = plans.value[ownership.id]
  const rows: StepRow[] = (chain?.steps ?? []).map((step) => {
    const base = {
      key: `step:${step.taskId}`,
      taskId: step.taskId,
      runId: step.runIds.at(-1),
      ...named(step.taskId)
    }
    if (step.outcome === 'merged') {
      return {
        ...base,
        kind: 'merged',
        detail: step.mergedSha?.slice(0, 7) ?? 'merged',
        mono: !!step.mergedSha
      }
    }
    if (step.outcome === 'failed') {
      return {
        ...base,
        kind: 'failed',
        detail: step.failure ? CHAIN_FAILURE_LABEL[step.failure.kind] : 'Failed'
      }
    }
    if (step.outcome === 'skipped')
      return { ...base, kind: 'skipped', detail: step.reason ?? 'Skipped' }
    return {
      ...base,
      kind: 'current',
      detail: chain?.pausedAt ? 'Finishing, then paused' : 'Current'
    }
  })
  const landing = chain?.landing
  if (landing) {
    rows.push({
      key: 'landing',
      kind: 'landing',
      title: landing.title || 'Land the episode',
      detail: landing.pr
        ? `PR #${landing.pr.number}`
        : chain.status === 'landed'
          ? 'Landed'
          : 'Landing',
      runId: landing.runIds.at(-1)
    })
  }
  for (const turn of chain?.coordination ?? []) {
    // Under the step it decided about (or landing), after that one's earlier turns.
    const at = rows.findLastIndex((r) =>
      turn.taskId
        ? r.taskId === turn.taskId
        : r.kind === 'landing' || (r.kind === 'coordinator' && !r.taskId)
    )
    const row: StepRow = {
      key: `coordinator:${turn.runId}`,
      kind: 'coordinator',
      ...(turn.taskId && { taskId: turn.taskId }),
      title: turn.outcome ?? turn.failure,
      detail: turn.endedAt ? 'Coordinator' : turn.decision ? 'Decided' : 'Deciding…',
      runId: turn.runId
    }
    rows.splice(at < 0 ? rows.length : at + 1, 0, row)
  }
  if (!plan) return rows
  // A landed or stopped episode is done; what's ready now waits for the next one.
  if (!chain || WORKING.includes(chain.status)) {
    rows.push(...plan.order.map((c) => planRow(c, 'pending', 'Pending')))
    rows.push(...plan.blocked.map((c) => planRow(c, 'blocked', 'Blocked')))
  }
  rows.push(...plan.humanOnly.map((c) => planRow(c, 'human', 'Only you')))
  return rows
}

/** What the chain is doing or waiting on, in a sentence; empty when its rows say it. */
function statusLine(ownership: WorkstreamOwnership, chain: Chain | null): string {
  const plan = plans.value[ownership.id]
  if (!chain) {
    if (plan?.waitReason) return `No episode yet. ${plan.waitReason}.`
    return plan?.order.length
      ? 'No episode yet. It starts with the first card on the next check.'
      : 'No episode yet: no card is ready.'
  }
  if (chain.pausedAt && isLive(chain)) return 'Paused. The step it is on finishes, then it waits.'
  if (chain.waitReason && chain.waitReason !== 'Stopped') return `${chain.waitReason}.`
  if (chain.status === 'landed' && plan?.order.length) {
    const n = plan.order.length
    return `${n === 1 ? '1 card is' : `${n} cards are`} ready for the next episode.`
  }
  return ''
}

/** "p2.5 only · not verification", from the ownership's label filter. */
function filterLine(ownership: WorkstreamOwnership): string {
  const f = ownership.filter
  return [
    f?.labels?.length ? `${f.labels.join(', ')} only` : '',
    f?.excludeLabels?.length ? `not ${f.excludeLabels.join(', ')}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

function openRow(row: StepRow, ownership: WorkstreamOwnership): void {
  if (row.runId) {
    familiar.showRun(row.runId)
    return
  }
  if (!row.taskId) return
  if (familiar.ownershipFor(ownership.workstream)?.id !== ownership.id) {
    notifyError({
      title: `Can't open ${row.ref ?? row.title}`,
      description: `It's on another project's board. Open ${ownership.projectRoot} to see it.`
    })
    return
  }
  openInBoard(row.taskId)
}

function openPr(url: string): void {
  window.api.openExternal(url).catch((error) => {
    notifyError({
      title: "Couldn't open the PR",
      error,
      description: `Open ${url} in your browser instead.`
    })
  })
}
</script>
