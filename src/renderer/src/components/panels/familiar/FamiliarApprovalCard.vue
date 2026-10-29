<template>
  <!-- Waiting on you: laid out like ChatPermissionPrompt's gated tool, so approvals read the same here and in chat -->
  <UCard
    v-if="approval"
    :ui="PENDING_UI"
  >
    <template #header>
      <div class="flex items-start gap-2">
        <UIcon
          name="i-lucide-shield-alert"
          class="size-4 shrink-0 mt-0.5 text-warning"
        />
        <div class="min-w-0 flex-1 space-y-1">
          <p class="type-item-title text-highlighted break-words">{{ latest.headline }}</p>
          <div class="flex flex-wrap items-center gap-1.5">
            <UBadge
              :label="ACTION_CLASS_META[approval.action].label"
              color="warning"
              variant="subtle"
              size="sm"
            />
            <UBadge
              :label="approval.brand"
              color="neutral"
              variant="outline"
              size="sm"
            />
            <span class="type-supporting font-mono text-muted truncate">{{ approval.tool }}</span>
            <span class="type-supporting text-dimmed">{{ timeAgo(approval.createdAt) }}</span>
          </div>
        </div>
      </div>
    </template>

    <div class="space-y-2">
      <div>
        <div class="flex items-center gap-1.5">
          <p class="type-supporting text-dimmed">Why</p>
          <UTooltip
            v-if="approval.whyByHost"
            text="The agent gave no reason, so a model summarized one from the run's recent activity."
          >
            <UBadge
              label="summarized"
              icon="i-lucide-sparkles"
              color="neutral"
              variant="outline"
              size="sm"
            />
          </UTooltip>
        </div>
        <p
          class="text-sm break-words"
          :class="approval.why ? 'text-default' : 'text-muted italic'"
        >
          {{ approval.why || 'No reason given' }}
        </p>
      </div>
      <div>
        <p class="type-supporting text-dimmed">What will happen</p>
        <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
        <div
          class="chat-markdown text-sm text-default"
          v-html="renderMarkdownPlain(describeGrant(approval.grant))"
        />
        <p
          v-if="approval.impact"
          class="text-sm text-default break-words"
        >
          {{ approval.impact }}
        </p>
      </div>
      <UCollapsible class="space-y-1.5">
        <UButton
          label="Details"
          color="neutral"
          variant="link"
          size="xs"
          trailing-icon="i-lucide-chevron-down"
          class="group px-0"
          :ui="{
            trailingIcon: 'group-data-[state=open]:rotate-180 transition-transform duration-200'
          }"
        />
        <template #content>
          <div class="max-h-64 overflow-auto rounded-md bg-default/60 px-2 py-1.5">
            <ToolResultJsonTree :value="approval.payload" />
          </div>
        </template>
      </UCollapsible>
    </div>

    <template #footer>
      <div class="flex flex-wrap items-center gap-2">
        <UButton
          v-if="actions.includes('approve')"
          label="Approve"
          icon="i-lucide-check"
          color="primary"
          variant="soft"
          size="sm"
          :loading="familiarActions.isBusy(busyKey)"
          @click="familiarActions.approve(approval)"
        />
        <UButton
          v-if="actions.includes('deny')"
          label="Deny"
          icon="i-lucide-x"
          color="neutral"
          variant="soft"
          size="sm"
          :disabled="familiarActions.isBusy(busyKey)"
          @click="familiarActions.deny(approval)"
        />
        <span class="flex-1" />
        <UButton
          v-if="!nested && actions.includes('open')"
          label="Timeline"
          icon="i-lucide-activity"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="familiar.showRun(approval.runId)"
        />
      </div>
    </template>
  </UCard>

  <!-- Decided: just what happened to it -->
  <UCard
    v-else
    variant="soft"
    :ui="DECIDED_UI"
  >
    <div class="flex items-center gap-2">
      <UIcon
        name="i-lucide-shield-check"
        class="size-4 shrink-0 text-muted"
      />
      <p class="type-supporting text-muted flex-1 min-w-0 break-words">{{ latest.headline }}</p>
      <span class="type-supporting text-dimmed">{{ timeAgo(latest.at) }}</span>
    </div>
  </UCard>
</template>

<script setup lang="ts">
/**
 * An approval's action card (spec-familiar-summary S4): the summary, the
 * agent's Why, the grant in plain words, Approve / Deny and the payload under
 * Details. ChatPermissionPrompt can't be reused: it decides through the chat store.
 */
import { computed } from 'vue'
import type { FamiliarFeedCard, InboxAction } from '@shared/familiar/types'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { timeAgo } from '@renderer/utils/timeAgo'
import { renderMarkdownPlain } from '@renderer/utils/markdown'
import ToolResultJsonTree from '@renderer/components/chat/ToolResultJsonTree.vue'
import { ACTION_CLASS_META, describeGrant } from './familiarFormat'

const props = defineProps<{
  card: FamiliarFeedCard
  /** Shown under its run card, whose Timeline button already opens the run. */
  nested?: boolean
}>()

const PENDING_UI = {
  root: 'ring-warning/40 bg-warning/5 divide-default',
  header: 'px-3 py-2 sm:px-3',
  body: 'px-3 py-2 sm:px-3',
  footer: 'px-3 py-2 sm:px-3'
}
const DECIDED_UI = { body: 'px-3 py-2 sm:px-3' }

const familiar = useFamiliarStore()
const familiarActions = useFamiliarActions()

const approval = computed(() =>
  props.card.item?.kind === 'approval' ? props.card.item.approval : null
)
const actions = computed<InboxAction[]>(() => props.card.item?.actions ?? [])
const latest = computed(() => props.card.updates[props.card.updates.length - 1])
const busyKey = computed(() => `approval:${approval.value?.id}`)
</script>
