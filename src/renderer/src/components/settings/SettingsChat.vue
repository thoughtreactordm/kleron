<template>
  <SettingsSection section="chat">
    <div
      v-show="
        anyVis(
          'chat.lastComposerSelection',
          'chat.defaultModel',
          'chat.defaultCwd',
          'chat.permissionMode',
          'chat.freshMode',
          'chat.hud.providerUsage',
          'chat.hud.bottomBarUsage',
          'usage.readCliLogins'
        )
      "
    >
      <p class="type-section-label text-muted mb-4">New Conversations</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.lastComposerSelection')"
          :label="label('chat.lastComposerSelection')"
          description="The agent and effort a new chat opens with. Updates whenever you change them in the composer; FAFO is never remembered across reloads."
        >
          <div class="flex flex-wrap items-center gap-2">
            <AgentSelector
              :selected-id="lastComposerAgentId"
              block
              variant="outline"
              class="w-64"
              @select="lastComposerAgentId = $event"
            />
            <USelect
              v-model="lastComposerEffort"
              :items="lastComposerEffortItems"
              value-key="value"
              class="w-40"
            />
          </div>
        </UFormField>
        <UFormField
          v-show="vis('chat.defaultModel')"
          :label="label('chat.defaultModel')"
          description="Used when a chat's agent isn't installed or available, and for new chats before you've picked an agent in the composer."
        >
          <AgentSelector
            :selected-id="chatDefaultModel"
            block
            variant="outline"
            class="w-64"
            @select="chatDefaultModel = $event"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.defaultCwd')"
          :label="label('chat.defaultCwd')"
          description="Where a new conversation runs. Active repo follows the Picker at creation time; PM root is the opened project folder. The choice is pinned per conversation — switching the Picker never redirects a running chat."
        >
          <USelect
            v-model="chatDefaultCwd"
            :items="WORKING_DIR_ITEMS"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.permissionMode')"
          :label="label('chat.permissionMode')"
          description="How Claude handles gated tools in new chats. Default prompts per tool; Auto runs tools without prompting (questions still surface); Plan presents a plan for approval first. The composer toggle persists here."
        >
          <USelect
            v-model="chatPermissionMode"
            :items="permissionModeItems"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.freshMode')"
          :label="label('chat.freshMode')"
          description="New conversations start with Fresh Mode on — every send creates a new thread. Each chat's composer toggle is independent and is not persisted across reloads."
        >
          <USwitch v-model="chatFreshMode" />
        </UFormField>
        <UFormField
          v-show="vis('chat.hud.providerUsage')"
          :label="label('chat.hud.providerUsage')"
          description="Show the active provider's session usage as one bar next to the context bar. Click it for weekly and per-model limits and credits. Polls the provider only while you are chatting with it."
        >
          <USwitch v-model="chatHudProviderUsage" />
        </UFormField>
        <UFormField
          v-show="vis('chat.hud.bottomBarUsage')"
          :label="label('chat.hud.bottomBarUsage')"
          description="Show plan usage on the left of the bottom bar for every signed-in account: session and weekly limits for Claude, Codex and Antigravity, the monthly allotment for Kiro, and the credit balance or key limit for OpenRouter and Vercel AI Gateway. Checks every 30 minutes even when you are not chatting (Kiro every 4 hours, since each check runs its CLI)."
        >
          <USwitch v-model="chatHudBottomBarUsage" />
        </UFormField>
        <UFormField
          v-show="vis('usage.readCliLogins')"
          :label="label('usage.readCliLogins')"
          description="Plan limits for Claude, Codex and Antigravity come from each vendor, using the login its CLI saved on this machine."
        >
          <USwitch v-model="usageReadCliLogins" />
          <ul class="type-supporting mt-2 list-disc space-y-1 ps-4 text-muted">
            <li>
              Claude: reads <code>~/.claude/.credentials.json</code> (or the macOS Keychain) and
              sends the token only to <code>api.anthropic.com/api/oauth/usage</code>.
            </li>
            <li>
              Codex: reads <code>~/.codex/auth.json</code> and sends the token only to
              <code>chatgpt.com/backend-api/wham/usage</code>.
            </li>
            <li>
              Antigravity (Google sign-in): runs <code>agy -p /usage</code> and
              <code>agy -p /credits</code>, read-only commands that start no agent turn. agy uses
              its own login; Kleron never sees it.
            </li>
            <li>Read-only: Kleron never refreshes, copies or stores any of these tokens.</li>
            <li>
              Off: no login is read, nothing is sent or run. Their usage bars say "usage reading
              off".
            </li>
          </ul>
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.allowFafo',
          'chat.allowAutoPermission',
          'chat.showEffortPicker',
          'chat.effortCeiling'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Guardrails</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.allowFafo')"
          :label="label('chat.allowFafo')"
          description="Offer the FAFO toggle, which runs an agent directly in your checkout on the current branch. Off hides it and runs every chat, card and task kickoff in an isolated worktree."
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.allowFafo" />
          </template>
          <USwitch v-model="chatAllowFafo" />
        </UFormField>
        <UFormField
          v-show="vis('chat.allowAutoPermission')"
          :label="label('chat.allowAutoPermission')"
          description="Offer the Auto permission mode, where the agent runs tools without asking. Off leaves Default and Plan, and a saved Auto falls back to Default. Codex and Cursor have no Default mode, so they keep theirs."
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.allowAutoPermission" />
          </template>
          <USwitch v-model="chatAllowAutoPermission" />
        </UFormField>
        <UFormField
          v-show="vis('chat.showEffortPicker')"
          :label="label('chat.showEffortPicker')"
          description="Show the reasoning effort picker in the composer. Hidden, chats run at the effort ceiling below (or the agent's default when it is Unlimited)."
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.showEffortPicker" />
          </template>
          <USwitch v-model="chatShowEffortPicker" />
        </UFormField>
        <UFormField
          v-show="vis('chat.effortCeiling')"
          :label="label('chat.effortCeiling')"
          description="The highest reasoning effort any chat, card kickoff or task may use. Higher requests run at the ceiling, lowered to the nearest level each agent supports."
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.effortCeiling" />
          </template>
          <USelect
            v-model="chatEffortCeiling"
            :items="EFFORT_CEILING_ITEMS"
            value-key="value"
            class="w-40"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="anyVis('chat.allowMultipleChats', 'chat.maxConversations', 'chat.messageWindowSize')"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">History</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.allowMultipleChats')"
          :label="label('chat.allowMultipleChats')"
          description="Let several chats be open side by side. Off keeps one open chat: picking another conversation swaps it in, and extra chats close (a chat mid-turn closes once its turn ends). Closed chats stay in the sidebar."
        >
          <template #hint>
            <SettingTierBadge setting-key="chat.allowMultipleChats" />
          </template>
          <USwitch v-model="chatAllowMultipleChats" />
        </UFormField>
        <UFormField
          v-show="vis('chat.maxConversations')"
          :label="label('chat.maxConversations')"
          description="Maximum conversations retained in the sidebar. Oldest unpinned conversations are pruned when this limit is exceeded."
        >
          <UInput
            v-model.number="chatMaxConversations"
            type="number"
            :min="5"
            :max="500"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.messageWindowSize')"
          :label="label('chat.messageWindowSize')"
          description="How many recent messages load and render when a conversation opens. Older messages stay off-screen behind a “Show earlier messages” button — smaller values make long chats open faster."
        >
          <UInput
            v-model.number="chatMessageWindowSize"
            type="number"
            :min="10"
            :max="500"
            class="w-32"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.densityMode',
          'chat.subagents.expandByDefault',
          'chat.tools.autoExpandMode',
          'chat.tools.maxVisibleCalls'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Transcript</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.densityMode')"
          :label="label('chat.densityMode')"
          :description="densityModeDescription"
        >
          <USelect
            v-model="chatDensityMode"
            :items="densityModeItems"
            value-key="value"
            class="w-56"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.subagents.expandByDefault')"
          :label="label('chat.subagents.expandByDefault')"
          description="Open subagent cards in the chat transcript expanded — prompt, activity, and result visible without a click. Off keeps them collapsed, even while the subagent is running, until you open one."
        >
          <USwitch v-model="chatSubagentsExpandByDefault" />
        </UFormField>
        <UFormField
          v-show="vis('chat.tools.autoExpandMode')"
          :label="label('chat.tools.autoExpandMode')"
          description="How tool calls expand in the chat transcript. Active tool only keeps only the currently running tool call open, collapsing finished ones so the chat stays clean and scannable."
        >
          <USelect
            v-model="chatToolsAutoExpandMode"
            :items="TOOL_EXPAND_MODE_ITEMS"
            value-key="value"
            class="w-80"
          />
        </UFormField>
        <UFormField
          v-show="vis('chat.tools.maxVisibleCalls')"
          :label="label('chat.tools.maxVisibleCalls')"
          description="How many tool calls to show in a round before folding the rest behind a “Show all” toggle. Keeps long tool sequences compact while still letting you expand each call individually."
        >
          <UInput
            v-model.number="chatToolsMaxVisibleCalls"
            type="number"
            :min="1"
            :max="20"
            class="w-32"
          />
        </UFormField>
      </div>
    </div>

    <div
      v-show="
        anyVis(
          'chat.queue.autoSend',
          'chat.warnOnAgentSwitch',
          'contextCards.maxPinned',
          'contextCards.autoDismissOnSend'
        )
      "
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Composer</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.queue.autoSend')"
          :label="label('chat.queue.autoSend')"
          description="The composer stays enabled during a turn — anything you type queues up. On, queued messages send automatically when the turn finishes. Off, they wait in the queue until you send or push them. Push always interrupts the running turn, either way."
        >
          <USwitch v-model="chatQueueAutoSend" />
        </UFormField>
        <UFormField
          v-show="vis('chat.warnOnAgentSwitch')"
          :label="label('chat.warnOnAgentSwitch')"
          description="Show a confirmation dialog when switching agents would break an active resume session in the current conversation."
        >
          <USwitch v-model="chatWarnOnAgentSwitch" />
        </UFormField>
        <UFormField
          v-show="vis('contextCards.maxPinned')"
          :label="label('contextCards.maxPinned')"
          description="Maximum number of context cards pinned to a conversation at once (1–20). Adding one past the limit drops the oldest."
        >
          <UInput
            v-model.number="maxPinned"
            type="number"
            :min="1"
            :max="20"
            class="w-24"
          />
        </UFormField>
        <UFormField
          v-show="vis('contextCards.autoDismissOnSend')"
          :label="label('contextCards.autoDismissOnSend')"
          description="Automatically dismiss unpinned context cards after sending a message."
        >
          <USwitch v-model="autoDismissOnSend" />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import type {
  ChatDensityMode,
  ChatEffortCeiling,
  ChatToolAutoExpandMode,
  LastComposerSelection,
  SettingsSchema
} from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const chatAllowMultipleChats = computed({
  get: () => settingsStore.get('chat.allowMultipleChats') as boolean,
  set: (v: boolean) => settingsStore.set('chat.allowMultipleChats', v)
})

const chatAllowFafo = computed({
  get: () => settingsStore.get('chat.allowFafo') as boolean,
  set: (v: boolean) => settingsStore.set('chat.allowFafo', v)
})

const chatAllowAutoPermission = computed({
  get: () => settingsStore.get('chat.allowAutoPermission') as boolean,
  set: (v: boolean) => settingsStore.set('chat.allowAutoPermission', v)
})

const chatShowEffortPicker = computed({
  get: () => settingsStore.get('chat.showEffortPicker') as boolean,
  set: (v: boolean) => settingsStore.set('chat.showEffortPicker', v)
})

const EFFORT_CEILING_ITEMS: Array<{ label: string; value: ChatEffortCeiling }> = [
  { label: 'Unlimited', value: 'unlimited' },
  { label: 'Ultracode', value: 'ultracode' },
  { label: 'Max', value: 'max' },
  { label: 'XHigh', value: 'xhigh' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' }
]

const chatEffortCeiling = computed({
  get: () => settingsStore.get('chat.effortCeiling') as ChatEffortCeiling,
  set: (v: ChatEffortCeiling) => settingsStore.set('chat.effortCeiling', v)
})

const chatDefaultModel = computed({
  get: () => settingsStore.get('chat.defaultModel') as string,
  set: (v: string) => settingsStore.set('chat.defaultModel', v)
})

const WORKING_DIR_ITEMS = [
  { label: 'Active repo', value: 'activeRepo' },
  { label: 'PM root', value: 'pmRoot' }
]

const chatDefaultCwd = computed({
  get: () => settingsStore.get('chat.defaultCwd'),
  set: (v: string) => settingsStore.set('chat.defaultCwd', v as SettingsSchema['chat.defaultCwd'])
})

// Reka's <SelectItem> rejects an empty-string value (it's reserved for clearing
// the selection), so the "Default" (inherit / no explicit effort) choice uses a
// sentinel that the computed getter/setter maps to/from the stored '' value.
const EFFORT_DEFAULT = '__default__'

const lastComposerEffortItems = [
  { label: 'Default', value: EFFORT_DEFAULT },
  { label: 'Ultracode', value: 'ultracode' },
  { label: 'Max', value: 'max' },
  { label: 'XHigh', value: 'xhigh' },
  { label: 'High', value: 'high' },
  { label: 'Medium', value: 'medium' },
  { label: 'Low', value: 'low' },
  { label: 'None', value: 'none' }
]

function patchLastComposer(patch: Partial<LastComposerSelection>): void {
  const current = settingsStore.get('chat.lastComposerSelection')
  void settingsStore.set('chat.lastComposerSelection', { ...current, ...patch })
}

const lastComposerAgentId = computed({
  get: () => {
    const sticky = settingsStore.get('chat.lastComposerSelection')
    return sticky.agentId || (settingsStore.get('chat.defaultModel') as string)
  },
  set: (v: string) => patchLastComposer({ agentId: v })
})

const lastComposerEffort = computed({
  get: () => settingsStore.get('chat.lastComposerSelection').effort || EFFORT_DEFAULT,
  set: (v: string) => patchLastComposer({ effort: v === EFFORT_DEFAULT ? '' : v })
})

const chatFreshMode = computed({
  get: () => settingsStore.get('chat.freshMode') as boolean,
  set: (v: boolean) => settingsStore.set('chat.freshMode', v)
})
const chatHudProviderUsage = computed({
  get: () => settingsStore.get('chat.hud.providerUsage') as boolean,
  set: (v: boolean) => settingsStore.set('chat.hud.providerUsage', v)
})
const chatHudBottomBarUsage = computed({
  get: () => settingsStore.get('chat.hud.bottomBarUsage') as boolean,
  set: (v: boolean) => settingsStore.set('chat.hud.bottomBarUsage', v)
})
const usageReadCliLogins = computed({
  get: () => settingsStore.get('usage.readCliLogins') as boolean,
  set: (v: boolean) => settingsStore.set('usage.readCliLogins', v)
})

const chatMessageWindowSize = computed({
  get: () => settingsStore.get('chat.messageWindowSize') as number,
  set: (v: number) => settingsStore.set('chat.messageWindowSize', v)
})

const chatMaxConversations = computed({
  get: () => settingsStore.get('chat.maxConversations') as number,
  set: (v: number) => settingsStore.set('chat.maxConversations', v)
})

const chatWarnOnAgentSwitch = computed({
  get: () => settingsStore.get('chat.warnOnAgentSwitch') as boolean,
  set: (v: boolean) => settingsStore.set('chat.warnOnAgentSwitch', v)
})

const permissionModeItems = [
  { label: 'Default', value: 'default' },
  { label: 'Auto', value: 'auto' },
  { label: 'Plan', value: 'plan' }
]

const chatPermissionMode = computed({
  get: () => settingsStore.get('chat.permissionMode'),
  set: (v: 'default' | 'auto' | 'plan') => settingsStore.set('chat.permissionMode', v)
})

const densityModeItems: Array<{ label: string; value: ChatDensityMode }> = [
  { label: 'Default / Cozy', value: 'default' },
  { label: 'Spacious', value: 'spacious' },
  { label: 'Compact', value: 'compact' },
  { label: 'Quiet', value: 'quiet' },
  { label: 'Verbose', value: 'verbose' }
]

const DENSITY_DESCRIPTIONS: Record<ChatDensityMode, string> = {
  default: 'Roomy spacing with tool activity fully expanded.',
  spacious: 'Airy spacing with tool-call cards kept open inside a subtle group box.',
  compact: 'Tighter spacing; tool rounds auto-collapse when done.',
  quiet: 'Tight spacing; hide tool results — messages and rich UI only.',
  verbose: "Default spacing, plus the agent's thoughts as they arrive. Every other mode hides them."
}

const chatDensityMode = computed({
  get: () => settingsStore.get('chat.densityMode') as ChatDensityMode,
  set: (v: ChatDensityMode) => settingsStore.set('chat.densityMode', v)
})

const densityModeDescription = computed(
  () => DENSITY_DESCRIPTIONS[chatDensityMode.value] ?? DENSITY_DESCRIPTIONS.default
)

const chatQueueAutoSend = computed({
  get: () => settingsStore.get('chat.queue.autoSend') as boolean,
  set: (v: boolean) => settingsStore.set('chat.queue.autoSend', v)
})

const chatSubagentsExpandByDefault = computed({
  get: () => settingsStore.get('chat.subagents.expandByDefault') as boolean,
  set: (v: boolean) => settingsStore.set('chat.subagents.expandByDefault', v)
})

const TOOL_EXPAND_MODE_ITEMS = [
  { label: 'Active tool only (auto-collapse when done)', value: 'active-only' },
  { label: 'Always collapsed', value: 'never' },
  { label: 'Always expanded', value: 'always' }
]

const chatToolsAutoExpandMode = computed({
  get: () =>
    (settingsStore.get('chat.tools.autoExpandMode') as ChatToolAutoExpandMode) ?? 'active-only',
  set: (v: ChatToolAutoExpandMode) => settingsStore.set('chat.tools.autoExpandMode', v)
})

const chatToolsMaxVisibleCalls = computed({
  get: () => (settingsStore.get('chat.tools.maxVisibleCalls') as number) ?? 4,
  set: (v: number) => settingsStore.set('chat.tools.maxVisibleCalls', v)
})

// ── Context cards ─────────────────────────────────────────────────────────────

const maxPinned = computed({
  get: () => settingsStore.get('contextCards.maxPinned') as number,
  set: (v: number) => settingsStore.set('contextCards.maxPinned', v)
})

const autoDismissOnSend = computed({
  get: () => settingsStore.get('contextCards.autoDismissOnSend') as boolean,
  set: (v: boolean) => settingsStore.set('contextCards.autoDismissOnSend', v)
})
</script>
