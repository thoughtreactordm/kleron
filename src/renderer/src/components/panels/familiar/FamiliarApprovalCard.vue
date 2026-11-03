<template>
  <FamiliarMessage
    :id="card.id"
    :text="voice.text"
    :at="approval?.createdAt ?? latest.at"
    :ask="voice.ask"
    :lead="lead"
    :expression="voice.ask ? 'needs' : 'idle'"
    :quiet="!voice.ask"
  >
    <!-- What it asks to do, the agent's reason, and your answer -->
    <FamiliarEmbed
      v-if="approval"
      :title="ACTION_CLASS_META[approval.action].label"
      :status="{ label: 'Waiting on you', color: 'warning', icon: 'i-lucide-shield-alert' }"
      ask
    >
      <p
        class="break-words"
        :class="approval.why ? 'text-default' : 'text-dimmed italic'"
      >
        {{ approval.why || 'No reason given.' }}
        <UTooltip
          v-if="approval.whyByHost"
          text="The agent gave no reason, so a model summarized one from the run's recent activity."
        >
          <UIcon
            name="i-lucide-sparkles"
            class="size-3 text-dimmed"
          />
        </UTooltip>
      </p>
      <p
        v-if="approval.impact"
        class="break-words text-muted"
      >
        {{ approval.impact }}
      </p>
      <div class="flex flex-wrap gap-1.5">
        <UBadge
          icon="i-lucide-terminal"
          :label="approval.tool"
          color="neutral"
          variant="soft"
          size="sm"
          class="font-mono"
        />
        <UBadge
          icon="i-lucide-bot"
          :label="approval.brand"
          color="neutral"
          variant="soft"
          size="sm"
        />
      </div>

      <template
        v-if="actions.includes('approve') || actions.includes('deny')"
        #footer
      >
        <UButton
          v-if="actions.includes('approve')"
          label="Allow"
          icon="i-lucide-check"
          v-bind="REPLY_BUTTON"
          :loading="familiarActions.isBusy(busyKey)"
          @click="familiarActions.approve(approval)"
        />
        <UButton
          v-if="actions.includes('deny')"
          label="Deny"
          icon="i-lucide-x"
          color="neutral"
          variant="outline"
          v-bind="REPLY_BUTTON"
          :disabled="familiarActions.isBusy(busyKey)"
          @click="familiarActions.deny(approval)"
        />
        <UDropdownMenu
          v-if="trustServer && actions.includes('approve')"
          :items="trustItems"
          :content="{ align: 'start' }"
        >
          <UButton
            :label="`Trust ${trustServer}…`"
            icon="i-lucide-shield-plus"
            color="neutral"
            variant="ghost"
            trailing-icon="i-lucide-chevron-down"
            v-bind="REPLY_BUTTON"
            :disabled="familiarActions.isBusy(busyKey)"
          />
        </UDropdownMenu>
      </template>
    </FamiliarEmbed>

    <template
      v-if="approval"
      #details
    >
      <FamiliarDetailsSection label="The grant">
        <FamiliarMarkdown
          :text="describeGrant(approval.grant)"
          class="chat-markdown chat-markdown-compact"
        />
      </FamiliarDetailsSection>
      <FamiliarDetailsSection label="Payload">
        <div class="max-h-64 overflow-auto rounded-md bg-default/60 px-2 py-1.5">
          <ToolResultJsonTree :value="approval.payload" />
        </div>
      </FamiliarDetailsSection>
    </template>

    <template
      v-if="approval"
      #tools
    >
      <UTooltip text="Timeline">
        <UButton
          icon="i-lucide-activity"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Timeline"
          @click="familiar.showRun(approval.runId)"
        />
      </UTooltip>
    </template>
  </FamiliarMessage>
</template>

<script setup lang="ts">
/**
 * An approval's action card (spec-familiar-summary S4) as Familiar asking:
 * "Can I …?", with an embed holding the agent's Why, the tool and Allow /
 * Deny; the grant in plain words and the payload open under Details. An
 * unknown MCP tool also offers "Trust <server>…", a loosen proposal. Once
 * decided, one quiet line.
 * ChatPermissionPrompt can't be reused: it decides through the chat store.
 */
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { FamiliarFeedCard, InboxAction, McpTrustLevel } from '@shared/familiar/types'
import { trustableMcpServer } from '@shared/familiar/tiers'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import ToolResultJsonTree from '@renderer/components/chat/ToolResultJsonTree.vue'
import FamiliarDetailsSection from './FamiliarDetailsSection.vue'
import FamiliarEmbed from './FamiliarEmbed.vue'
import FamiliarMessage from './FamiliarMessage.vue'
import { approvalVoice } from './familiarVoice'
import { ACTION_CLASS_META, MCP_TRUST_META, describeGrant, REPLY_BUTTON } from './familiarFormat'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

const props = defineProps<{
  card: FamiliarFeedCard
  /** First of a run of Familiar's messages. */
  lead?: boolean
}>()

const familiar = useFamiliarStore()
const familiarActions = useFamiliarActions()

const approval = computed(() =>
  props.card.item?.kind === 'approval' ? props.card.item.approval : null
)
const voice = computed(() => approvalVoice(props.card, approval.value))
const actions = computed<InboxAction[]>(() => props.card.item?.actions ?? [])
const latest = computed(() => props.card.updates[props.card.updates.length - 1])
const busyKey = computed(() => `approval:${approval.value?.id}`)

/** An unknown MCP tool's server, which a loosen proposal can trust (§6, amended 2026-10-30). */
const trustServer = computed(() =>
  approval.value?.action === 'unknown' ? trustableMcpServer(approval.value.tool) : null
)

const trustItems = computed<DropdownMenuItem[]>(() =>
  (['read', 'all'] as McpTrustLevel[]).map((level) => ({
    label: `Trust for ${MCP_TRUST_META[level].label.toLowerCase()}`,
    description: MCP_TRUST_META[level].description,
    onSelect: () => {
      if (approval.value && trustServer.value) {
        void familiarActions.trustMcp(approval.value, trustServer.value, level)
      }
    }
  }))
)
</script>
