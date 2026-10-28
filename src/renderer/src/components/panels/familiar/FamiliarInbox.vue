<template>
  <PanelEmpty
    v-if="!familiar.inbox.length"
    icon="i-lucide-inbox"
    title="Nothing waiting for you"
    description="Approvals, stopped runs, parked chains, landed episodes, missed schedules and the daily brief show up here."
  />
  <div
    v-else
    class="p-3 space-y-3"
  >
    <UCard
      v-for="item in familiar.inbox"
      :key="item.id"
      variant="outline"
      :ui="CARD_UI"
    >
      <!-- Approval: the exact action and payload, waiting on you (D14) -->
      <template v-if="item.kind === 'approval'">
        <div class="flex items-start gap-2">
          <UIcon
            name="i-lucide-shield-question"
            class="size-4 shrink-0 mt-0.5 text-warning"
          />
          <div class="min-w-0 flex-1 space-y-1.5">
            <p class="type-item-title text-highlighted break-words">
              {{ item.approval.summary }}
            </p>
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                :label="ACTION_CLASS_META[item.approval.action].label"
                color="warning"
                variant="subtle"
                size="sm"
              />
              <UBadge
                :label="item.approval.brand"
                color="neutral"
                variant="outline"
                size="sm"
              />
              <span class="type-supporting font-mono text-muted truncate">
                {{ item.approval.tool }}
              </span>
              <span class="type-supporting text-dimmed">{{ timeAgo(item.createdAt) }}</span>
            </div>
            <p class="type-supporting text-muted">
              {{ grantLabel(item.approval) }}
            </p>
            <pre
              class="max-h-48 overflow-auto rounded-md bg-elevated p-2 font-mono text-xs text-default whitespace-pre-wrap break-all"
              >{{ payloadText(item.approval.payload) }}</pre
            >
          </div>
        </div>
      </template>

      <!-- A run that stopped short: interrupted, parked, or done waiting -->
      <template v-else-if="item.kind === 'run'">
        <div class="flex items-start gap-2">
          <UIcon
            :name="familiarRunBadge(item.run).icon"
            :class="['size-4 shrink-0 mt-0.5', BADGE_COLOR_CLASS[familiarRunBadge(item.run).color]]"
          />
          <div class="min-w-0 flex-1 space-y-1.5">
            <p class="type-item-title text-highlighted break-words">
              {{ goalLabel(item.run) }}
            </p>
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                :label="familiarRunBadge(item.run).label"
                :color="familiarRunBadge(item.run).color"
                variant="subtle"
                size="sm"
              />
              <span class="type-supporting text-muted truncate">
                {{ mandateName(item.run.mandateId) }}
              </span>
              <span class="type-supporting text-dimmed">{{ timeAgo(item.createdAt) }}</span>
            </div>
            <p
              v-if="item.run.recovery?.stopReason"
              class="text-sm text-default break-words"
            >
              {{ item.run.recovery.stopReason }}
            </p>
            <p
              v-if="recoveryLine(item.run)"
              class="type-supporting text-muted font-mono truncate"
            >
              {{ recoveryLine(item.run) }}
            </p>
          </div>
        </div>
      </template>

      <!-- A chain parked on a card that failed, with its retries spent (CH7) -->
      <template v-else-if="item.kind === 'chain'">
        <div class="flex items-start gap-2">
          <UIcon
            name="i-lucide-octagon-pause"
            class="size-4 shrink-0 mt-0.5 text-warning"
          />
          <div class="min-w-0 flex-1 space-y-1.5">
            <p class="type-item-title text-highlighted break-words">
              {{ item.card ? `${item.card.ref} · ${item.card.title}` : item.step.taskId }}
            </p>
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                label="Chain parked"
                color="warning"
                variant="subtle"
                size="sm"
              />
              <UBadge
                v-if="item.step.failure"
                :label="FAILURE_LABEL[item.step.failure.kind]"
                color="neutral"
                variant="outline"
                size="sm"
              />
              <span class="type-supporting font-mono text-muted truncate">
                {{ item.chain.phaseBranch }}
              </span>
              <span class="type-supporting text-dimmed">{{ timeAgo(item.createdAt) }}</span>
            </div>
            <p class="text-sm text-default break-words">
              {{ attemptsLine(item.step) }} {{ item.step.reason }}
            </p>
            <p
              v-if="item.dependents.length"
              class="type-supporting text-muted"
            >
              {{ item.dependents.join(', ') }}
              {{ item.dependents.length === 1 ? 'depends' : 'depend' }} on this card, so the chain
              can't skip it.
            </p>
            <UCollapsible
              v-if="item.step.failure?.output"
              class="space-y-1.5"
            >
              <UButton
                label="Output"
                color="neutral"
                variant="link"
                size="xs"
                trailing-icon="i-lucide-chevron-down"
                class="group px-0"
                :ui="{
                  trailingIcon:
                    'group-data-[state=open]:rotate-180 transition-transform duration-200'
                }"
              />
              <template #content>
                <pre
                  class="max-h-64 overflow-auto rounded-md bg-elevated p-2 font-mono text-xs text-default whitespace-pre-wrap break-all"
                  >{{ item.step.failure.output }}</pre
                >
              </template>
            </UCollapsible>
          </div>
        </div>
      </template>

      <!-- An episode's landing: parked on the base merge, the checks or no PR; or its PR opened -->
      <template v-else-if="item.kind === 'episode'">
        <div class="flex items-start gap-2">
          <UIcon
            :name="
              item.chain.status === 'landed'
                ? 'i-lucide-git-pull-request'
                : 'i-lucide-octagon-pause'
            "
            :class="[
              'size-4 shrink-0 mt-0.5',
              item.chain.status === 'landed' ? 'text-success' : 'text-warning'
            ]"
          />
          <div class="min-w-0 flex-1 space-y-1.5">
            <p class="type-item-title text-highlighted break-words">
              {{ item.chain.landing?.title ?? `Episode ${item.episode}` }}
            </p>
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                :label="item.chain.status === 'landed' ? 'PR opened' : 'Landing parked'"
                :color="item.chain.status === 'landed' ? 'success' : 'warning'"
                variant="subtle"
                size="sm"
              />
              <UBadge
                v-if="item.chain.landing?.failure"
                :label="LANDING_FAILURE_LABEL[item.chain.landing.failure.kind]"
                color="neutral"
                variant="outline"
                size="sm"
              />
              <span class="type-supporting font-mono text-muted truncate">
                {{ item.chain.phaseBranch }} → {{ item.chain.base.branch }}
              </span>
              <span class="type-supporting text-dimmed">{{ timeAgo(item.createdAt) }}</span>
            </div>
            <p
              v-if="item.chain.waitReason"
              class="text-sm text-default break-words"
            >
              {{ item.chain.waitReason }}.
            </p>
            <p
              v-if="item.cards.length"
              class="type-supporting text-muted"
            >
              {{ item.cards.map((c) => c.ref).join(', ') }}
              {{ item.cards.length === 1 ? 'is' : 'are' }} merged and not Done yet.
            </p>
            <UCollapsible
              v-if="item.chain.landing?.failure?.output"
              class="space-y-1.5"
            >
              <UButton
                label="Details"
                color="neutral"
                variant="link"
                size="xs"
                trailing-icon="i-lucide-chevron-down"
                class="group px-0"
                :ui="{
                  trailingIcon:
                    'group-data-[state=open]:rotate-180 transition-transform duration-200'
                }"
              />
              <template #content>
                <pre
                  class="max-h-64 overflow-auto rounded-md bg-elevated p-2 font-mono text-xs text-default whitespace-pre-wrap break-all"
                  >{{ item.chain.landing.failure.output }}</pre
                >
              </template>
            </UCollapsible>
          </div>
        </div>
      </template>

      <!-- Missed scheduled slots, offered instead of run (Q2) -->
      <template v-else-if="item.kind === 'catch-up'">
        <div class="flex items-start gap-2">
          <UIcon
            name="i-lucide-calendar-clock"
            class="size-4 shrink-0 mt-0.5 text-info"
          />
          <div class="min-w-0 flex-1 space-y-1.5">
            <p class="type-item-title text-highlighted break-words">
              {{ item.offer.label }}
            </p>
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                label="Missed"
                color="info"
                variant="subtle"
                size="sm"
              />
              <span class="type-supporting text-dimmed">{{ timeAgo(item.createdAt) }}</span>
            </div>
            <p class="type-supporting text-muted">
              Due {{ describeSlot(item.offer.slotAt) }} while Kleron was asleep or closed. Run it
              once now, or skip to the next slot.
            </p>
          </div>
        </div>
      </template>

      <!-- Today's brief: it reads in the Brief tab -->
      <template v-else>
        <div class="flex items-center gap-2">
          <UIcon
            name="i-lucide-newspaper"
            class="size-4 shrink-0 text-primary"
          />
          <p class="type-item-title text-highlighted flex-1">Brief for {{ item.brief.day }}</p>
          <span class="type-supporting text-dimmed">{{ timeAgo(item.createdAt) }}</span>
          <UButton
            label="Read"
            icon="i-lucide-square-arrow-out-up-right"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="familiar.showBrief(item.brief.day)"
          />
        </div>
      </template>

      <template
        v-if="item.kind !== 'brief'"
        #footer
      >
        <div class="flex flex-wrap items-center justify-end gap-2">
          <template v-if="item.kind === 'approval'">
            <UButton
              v-if="item.actions.includes('open')"
              label="Open run"
              icon="i-lucide-square-arrow-out-up-right"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="familiar.showRun(item.approval.runId)"
            />
            <UButton
              v-if="item.actions.includes('deny')"
              label="Deny"
              icon="i-lucide-x"
              color="neutral"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(`approval:${item.approval.id}`)"
              @click="actions.deny(item.approval)"
            />
            <UButton
              v-if="item.actions.includes('approve')"
              label="Approve"
              icon="i-lucide-check"
              size="xs"
              :loading="actions.isBusy(`approval:${item.approval.id}`)"
              @click="actions.approve(item.approval)"
            />
          </template>
          <template v-else-if="item.kind === 'run'">
            <UButton
              v-if="item.actions.includes('open')"
              label="Open"
              icon="i-lucide-square-arrow-out-up-right"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="familiar.showRun(item.run.id)"
            />
            <UButton
              v-if="item.actions.includes('discard')"
              label="Discard"
              icon="i-lucide-trash-2"
              color="error"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(`run:${item.run.id}`)"
              @click="actions.discardRun(item.run)"
            />
            <UButton
              v-if="item.actions.includes('continue')"
              label="Continue in chat"
              icon="i-lucide-messages-square"
              color="neutral"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(`run:${item.run.id}`)"
              @click="actions.continueInChat(item.run)"
            />
            <UButton
              v-if="item.actions.includes('resume')"
              label="Resume"
              icon="i-lucide-play"
              size="xs"
              :loading="actions.isBusy(`run:${item.run.id}`)"
              @click="actions.resumeRun(item.run)"
            />
          </template>
          <template v-else-if="item.kind === 'chain'">
            <UButton
              v-if="item.actions.includes('open')"
              label="Open run"
              icon="i-lucide-square-arrow-out-up-right"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="familiar.showRun(item.run.id)"
            />
            <UButton
              v-if="item.actions.includes('stop-chain')"
              label="Stop chain"
              icon="i-lucide-square"
              color="error"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(item.id)"
              @click="actions.stopChain(item)"
            />
            <UButton
              v-if="item.actions.includes('skip-card')"
              label="Skip card"
              icon="i-lucide-skip-forward"
              color="neutral"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(item.id) || item.dependents.length > 0"
              @click="actions.skipChainStep(item)"
            />
            <UButton
              v-if="item.actions.includes('continue')"
              label="Continue in chat"
              icon="i-lucide-messages-square"
              color="neutral"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(item.id) || actions.isBusy(`run:${item.run.id}`)"
              @click="actions.continueInChat(item.run)"
            />
            <UButton
              v-if="item.actions.includes('retry')"
              label="Retry"
              icon="i-lucide-rotate-ccw"
              size="xs"
              :loading="actions.isBusy(item.id)"
              @click="actions.retryChainStep(item)"
            />
          </template>
          <template v-else-if="item.kind === 'episode'">
            <UButton
              v-if="item.actions.includes('open') && item.chain.landing?.runIds.length"
              label="Open run"
              icon="i-lucide-square-arrow-out-up-right"
              color="neutral"
              variant="ghost"
              size="xs"
              @click="familiar.showRun(item.chain.landing.runIds.at(-1)!)"
            />
            <UButton
              v-if="item.chain.landing?.pr"
              :label="`Open PR #${item.chain.landing.pr.number}`"
              icon="i-lucide-git-pull-request"
              color="neutral"
              variant="outline"
              size="xs"
              @click="openPr(item.chain.landing.pr.url)"
            />
            <UButton
              v-if="item.actions.includes('stop-chain')"
              label="Stop chain"
              icon="i-lucide-square"
              color="error"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(item.id)"
              @click="actions.stopChain(item)"
            />
            <UButton
              v-if="item.actions.includes('retry')"
              label="Retry"
              icon="i-lucide-rotate-ccw"
              size="xs"
              :loading="actions.isBusy(item.id)"
              @click="actions.retryLanding(item)"
            />
            <UButton
              v-if="item.actions.includes('mark-done')"
              label="Mark episode cards Done"
              icon="i-lucide-check-check"
              size="xs"
              :loading="actions.isBusy(item.id)"
              @click="actions.markEpisodeDone(item)"
            />
          </template>
          <template v-else-if="item.kind === 'catch-up'">
            <UButton
              v-if="item.actions.includes('skip')"
              label="Skip"
              icon="i-lucide-skip-forward"
              color="neutral"
              variant="outline"
              size="xs"
              :disabled="actions.isBusy(`catch-up:${item.offer.sourceId}`)"
              @click="actions.skipCatchUp(item.offer)"
            />
            <UButton
              v-if="item.actions.includes('run-now')"
              label="Run now"
              icon="i-lucide-play"
              size="xs"
              :loading="actions.isBusy(`catch-up:${item.offer.sourceId}`)"
              @click="actions.runCatchUp(item.offer)"
            />
          </template>
        </div>
      </template>
    </UCard>
  </div>
</template>

<script setup lang="ts">
import type {
  Approval,
  ChainFailureKind,
  ChainLandingFailure,
  ChainStep,
  Run
} from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { BADGE_COLOR_CLASS, familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { timeAgo } from '@renderer/utils/timeAgo'
import { notifyError } from '@renderer/utils/notifyError'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { describeSlot } from '@shared/familiar/wallClock'
import { ACTION_CLASS_META } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3', footer: 'px-3 py-2 sm:px-3' }

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { goalLabel, mandateName } = useFamiliarLabels()

/** What approving mints: a one-shot grant for exactly this call (D13). */
function grantLabel(approval: Approval): string {
  const g = approval.grant
  return g.kind === 'git'
    ? `Approving allows one ${g.action} of ${g.target} to ${g.remote}.`
    : `Approving allows this exact ${g.tool} call once.`
}

function payloadText(payload: unknown): string {
  if (typeof payload === 'string') return payload
  return JSON.stringify(payload, null, 2) ?? String(payload)
}

/** A failed chain step's kind, as its badge says it. */
const FAILURE_LABEL: Record<ChainFailureKind, string> = {
  checks: 'New check failures',
  run: 'Run stopped',
  blocked: 'Blocked',
  'no-commits': 'No commits',
  uncommitted: 'Uncommitted changes',
  branch: "Branch can't merge"
}

/** Why a landing parked, as its badge says it. */
const LANDING_FAILURE_LABEL: Record<ChainLandingFailure['kind'], string> = {
  conflict: 'Merge conflict',
  checks: 'New check failures',
  'no-pr': 'No PR'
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

/** "Failed after a retry." for a step that had one, so the reason reads as the last attempt's. */
function attemptsLine(step: ChainStep): string {
  const retries = step.retries ?? 0
  if (!retries) return ''
  return `Failed after ${retries === 1 ? 'a retry' : `${retries} retries`}:`
}

/** Branch and worktree state the recovery record holds. */
function recoveryLine(run: Run): string {
  const r = run.recovery
  if (!r) return ''
  return [
    r.branch,
    r.commits?.length ? `${r.commits.length} commits` : '',
    r.dirtyFiles?.length ? `${r.dirtyFiles.length} uncommitted files` : '',
    r.stage ? `at ${r.stage}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}
</script>
