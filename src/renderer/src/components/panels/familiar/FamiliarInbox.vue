<template>
  <PanelEmpty
    v-if="!familiar.inbox.length"
    icon="i-lucide-inbox"
    title="Nothing waiting for you"
    description="Approvals, stopped runs, missed schedules and the daily brief show up here."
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

      <!-- Today's brief -->
      <template v-else>
        <div class="flex items-center gap-2 mb-2">
          <UIcon
            name="i-lucide-newspaper"
            class="size-4 shrink-0 text-primary"
          />
          <p class="type-item-title text-highlighted flex-1">Brief for {{ item.brief.day }}</p>
          <UButton
            :icon="briefOpen.has(item.id) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
            :label="briefOpen.has(item.id) ? 'Hide' : 'Open'"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="toggleBrief(item.id)"
          />
        </div>
        <MarkdownViewer
          v-if="briefOpen.has(item.id)"
          :content="item.brief.markdown"
        />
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
import { ref } from 'vue'
import type { Approval, Run } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { BADGE_COLOR_CLASS, familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { timeAgo } from '@renderer/utils/timeAgo'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import { describeSlot } from '@shared/familiar/wallClock'
import { ACTION_CLASS_META } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3', footer: 'px-3 py-2 sm:px-3' }

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { goalLabel, mandateName } = useFamiliarLabels()

const briefOpen = ref(new Set<string>())
function toggleBrief(id: string): void {
  if (!briefOpen.value.delete(id)) briefOpen.value.add(id)
}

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
