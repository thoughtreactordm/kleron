<template>
  <SettingsSection
    label="Chat"
    description="Default model and behavior for the Chat view."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('chat.defaultModel')"
        label="Default Chat Model"
        description="The fallback agent for a new chat when you haven't picked one in the composer yet. Last composer selection (below) takes precedence."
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
        label="Default Directory"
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
        v-show="vis('chat.lastComposerSelection')"
        label="Last Composer Selection"
        description="New chats start with this agent and effort — updated whenever you change them in the command bar. FAFO is never remembered across reloads."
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
        v-show="vis('chat.showThinkingBlocks')"
        label="Show Thinking Blocks"
        description="Display agent thinking and reasoning blocks in the chat transcript. Disable to keep the transcript clean."
      >
        <USwitch v-model="chatShowThinkingBlocks" />
      </UFormField>
      <UFormField
        v-show="vis('chat.freshMode')"
        label="Default Fresh Mode"
        description="New conversations start with Fresh Mode on — every send creates a new thread. Each chat's composer toggle is independent and is not persisted across reloads."
      >
        <USwitch v-model="chatFreshMode" />
      </UFormField>
      <UFormField
        v-show="vis('chat.maxConversations')"
        label="Max Conversations"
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
        label="Message Window Size"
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
      <UFormField
        v-show="vis('chat.warnOnAgentSwitch')"
        label="Warn on Agent Switch"
        description="Show a confirmation dialog when switching agents would break an active resume session in the current conversation."
      >
        <USwitch v-model="chatWarnOnAgentSwitch" />
      </UFormField>
      <UFormField
        v-show="vis('chat.giphyApiKey')"
        label="GIPHY API Key"
        description="Required for the gag GIF picker in chat. GIPHY search will stay disabled until this is set."
      >
        <UInput
          v-model="chatGiphyApiKey"
          type="password"
          placeholder="Enter your GIPHY API key"
          class="w-full max-w-xl font-mono"
        />
      </UFormField>
      <UFormField
        v-show="vis('chat.claudeStreamInput')"
        label="Stream Input (Experimental)"
        description="Send prompts to Claude Code via --input-format stream-json. Keep off until billing P0 is confirmed."
      >
        <USwitch v-model="chatClaudeStreamInput" />
      </UFormField>
      <UFormField
        v-show="vis('chat.claudeSessionIdleTimeoutMinutes')"
        label="Session Idle Timeout (minutes)"
        description="Minutes of inactivity before a Claude session is considered idle. A new session ID is issued on the next send."
      >
        <UInput
          v-model.number="chatClaudeSessionIdleTimeoutMinutes"
          type="number"
          :min="1"
          :max="480"
          class="w-32"
        />
      </UFormField>
      <UFormField
        v-show="vis('chat.permissionMode')"
        label="Default Permission Mode"
        description="How the agent handles gated tools in new Claude stream chats. Default prompts per tool; Auto runs tools without prompting (questions still surface); Plan presents a plan for approval first. The composer toggle persists here."
      >
        <USelect
          v-model="chatPermissionMode"
          :items="permissionModeItems"
          value-key="value"
          class="w-48"
        />
      </UFormField>
      <UFormField
        v-show="vis('chat.densityMode')"
        label="Chat Density"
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
        v-show="vis('chat.queue.autoSend')"
        label="Auto-Send Queued Messages"
        description="The composer stays enabled during a turn — anything you type queues up. On, queued messages send automatically when the turn finishes. Off, they wait in the queue until you send or push them. Push always interrupts the running turn, either way."
      >
        <USwitch v-model="chatQueueAutoSend" />
      </UFormField>
      <UFormField
        v-show="vis('chat.subagents.expandByDefault')"
        label="Expand Subagents by Default"
        description="Open subagent cards in the chat transcript expanded — prompt, activity, and result visible without a click. Off keeps them collapsed, even while the subagent is running, until you open one."
      >
        <USwitch v-model="chatSubagentsExpandByDefault" />
      </UFormField>
      <UFormField
        v-show="vis('chat.tools.autoExpandMode')"
        label="Tool Call Expansion"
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
        label="Max Visible Tool Calls"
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

      <!-- ── Artifacts ──────────────────────────────────────────────────── -->
      <UFormField
        v-show="vis('artifacts.enabled')"
        label="Artifacts"
        description="Let agents publish self-contained documents (HTML, SVG, Markdown, Mermaid) into the git-tracked .kleron/artifacts/ store and open them in the Artifact panel."
      >
        <USwitch v-model="artifactsEnabled" />
      </UFormField>

      <UFormField
        v-show="vis('artifacts.networkAllowlist')"
        label="Artifact network allowlist"
        description="Hosts an HTML artifact may load scripts, styles and fonts from. Everything else is cancelled; file:// and localhost stay blocked whatever is listed here."
      >
        <UInputTags
          v-model="artifactNetworkAllowlist"
          placeholder="cdn.example.com"
          icon="i-lucide-globe"
          add-on-blur
          class="w-full"
        />
      </UFormField>

      <UFormField
        v-show="vis('artifacts.refineExecutor')"
        label="Refine artifacts with"
        description="Where the artifact panel's Refine action runs by default. Every refinement still lets you pick something else for that one run."
      >
        <USelect
          v-model="artifactRefineExecutor"
          :items="refineExecutorItems"
          value-key="value"
          class="w-64"
        />
      </UFormField>

      <UFormField
        v-show="vis('artifacts.refineAgent')"
        label="Refine model"
        description="The model that executor refines with. Leave it unset to use the executor's own default — the Claude CLI default, or the Delegator's default delegate."
      >
        <div class="flex items-center gap-1">
          <AgentSelector
            :selected-id="artifactRefineAgent || null"
            variant="outline"
            @select="artifactRefineAgent = $event"
          />
          <UButton
            v-if="artifactRefineAgent"
            icon="i-lucide-x"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Clear the refine model"
            @click="artifactRefineAgent = ''"
          />
        </div>
      </UFormField>

      <!-- ── Speech (TTS/STT) ───────────────────────────────────────────── -->
      <UFormField
        v-show="vis('chat.speech.enabled')"
        label="Speech"
        description="Voice input and output for chat. Local providers keep audio on-device; nothing is sent to the cloud."
      >
        <USwitch v-model="chatSpeechEnabled" />
      </UFormField>

      <div
        v-show="vis('chat.speech.tts.enabled')"
        :class="{ 'opacity-40 pointer-events-none': !chatSpeechEnabled }"
        class="space-y-6"
      >
        <UFormField
          label="Read Messages Aloud"
          description="Show a Speak control on assistant messages to play them with the selected voice."
        >
          <USwitch v-model="chatSpeechTtsEnabled" />
        </UFormField>
        <UFormField
          label="Voice Engine"
          description="Piper is bundled, offline, and consistent across platforms. System uses your OS voices (quality varies, weakest on Linux)."
        >
          <USelect
            v-model="chatSpeechTtsProvider"
            :items="ttsProviderItems"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          label="Voice"
          description="Voice used for spoken messages. Leave on Default to use the engine's built-in voice."
        >
          <USelect
            v-model="chatSpeechTtsVoice"
            :items="voiceItems"
            value-key="value"
            class="w-64"
          />
        </UFormField>
        <UFormField
          label="Rate"
          :description="`Playback speed (${chatSpeechTtsRate.toFixed(2)}×).`"
        >
          <USlider
            v-model="chatSpeechTtsRate"
            :min="0.5"
            :max="2"
            :step="0.05"
            class="w-64"
          />
        </UFormField>
      </div>

      <!-- ── Speech-to-text (dictation) ───────────────────────────────────── -->
      <div
        v-show="vis('chat.speech.stt.enabled')"
        :class="{ 'opacity-40 pointer-events-none': !chatSpeechEnabled }"
        class="space-y-6"
      >
        <UFormField
          label="Dictate Prompts"
          description="Show a mic button in the chat prompt to dictate messages. Transcripts are inserted for review — never sent automatically."
        >
          <USwitch v-model="chatSpeechSttEnabled" />
        </UFormField>
        <UFormField
          label="Recognition Engine"
          description="Whisper is bundled, offline, and consistent across platforms; it downloads a model on first use. System uses the browser's recognition (experimental, may use a network service)."
        >
          <USelect
            v-model="chatSpeechSttProvider"
            :items="sttProviderItems"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <template v-if="chatSpeechSttProvider === 'whisper'">
          <UFormField
            label="Model"
            description="Larger models are more accurate but slower and bigger to download."
          >
            <div class="flex items-center gap-3">
              <USelect
                v-model="chatSpeechSttModel"
                :items="sttModelItems"
                value-key="value"
                class="w-64"
              />
              <UButton
                :loading="stt.state.status === 'installing'"
                :disabled="stt.isActive()"
                color="neutral"
                variant="subtle"
                size="sm"
                icon="i-lucide-download"
                label="Download"
                @click="downloadModel"
              />
            </div>
          </UFormField>
          <p
            v-if="modelStatusText"
            class="text-xs text-muted -mt-4"
          >
            {{ modelStatusText }}
          </p>
        </template>
        <UFormField
          label="Language"
          description="Spoken language. Use 'auto' to detect, or a code like 'en', 'es', 'fr'."
        >
          <UInput
            v-model="chatSpeechSttLanguage"
            placeholder="auto"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-if="chatSpeechSttProvider === 'whisper'"
          label="Custom whisper-cli path"
          description="Optional. Point at your own whisper-cli binary instead of the bundled one."
        >
          <UInput
            v-model="chatSpeechSttBinaryPath"
            placeholder="(bundled)"
            class="w-full"
          />
        </UFormField>
        <UFormField
          v-if="chatSpeechSttProvider === 'whisper'"
          label="Custom model path"
          description="Optional. Point at your own GGML model file to skip the managed download."
        >
          <UInput
            v-model="chatSpeechSttModelPath"
            placeholder="(managed download)"
            class="w-full"
          />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useSpeech } from '@renderer/composables/useSpeech'
import { useSpeechToText } from '@renderer/composables/useSpeechToText'
import { LOOP_EXECUTOR_IDS, LOOP_EXECUTOR_OPTIONS, loopExecutorOption } from '@shared/loop'
import type {
  ChatDensityMode,
  ChatToolAutoExpandMode,
  LastComposerSelection,
  SettingsSchema
} from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()
const capStore = useCapabilitiesStore()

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

const chatShowThinkingBlocks = computed({
  get: () => settingsStore.get('chat.showThinkingBlocks') as boolean,
  set: (v: boolean) => settingsStore.set('chat.showThinkingBlocks', v)
})

const chatFreshMode = computed({
  get: () => settingsStore.get('chat.freshMode') as boolean,
  set: (v: boolean) => settingsStore.set('chat.freshMode', v)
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

const chatGiphyApiKey = computed({
  get: () => settingsStore.get('chat.giphyApiKey') as string,
  set: (v: string) => settingsStore.set('chat.giphyApiKey', v)
})

const chatClaudeStreamInput = computed({
  get: () => settingsStore.get('chat.claudeStreamInput') as boolean,
  set: (v: boolean) => settingsStore.set('chat.claudeStreamInput', v)
})

const chatClaudeSessionIdleTimeoutMinutes = computed({
  get: () => settingsStore.get('chat.claudeSessionIdleTimeoutMinutes') as number,
  set: (v: number) => settingsStore.set('chat.claudeSessionIdleTimeoutMinutes', v)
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
  { label: 'Quiet', value: 'quiet' }
]

const DENSITY_DESCRIPTIONS: Record<ChatDensityMode, string> = {
  default: 'Current spacing with thinking and tool activity fully expanded.',
  spacious: 'Airy spacing with tool-call cards kept open inside a subtle group box.',
  compact: 'Tighter spacing; thinking and tool rounds auto-collapse when done.',
  quiet: 'Tight spacing; hide thinking and tool results — messages and rich UI only.'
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

// ── Artifacts ─────────────────────────────────────────────────────────────────

const artifactsEnabled = computed({
  get: () => settingsStore.get('artifacts.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('artifacts.enabled', v)
})

const artifactNetworkAllowlist = computed({
  get: () => settingsStore.get('artifacts.networkAllowlist') as string[],
  set: (v: string[]) => settingsStore.set('artifacts.networkAllowlist', v)
})

// The same executor catalog Ouro's node inspector picks from — a refinement is
// a one-shot run on the very same registry.
const refineExecutorItems = LOOP_EXECUTOR_OPTIONS.map((o) => ({
  label: o.label,
  value: o.id,
  description: o.description
}))

const artifactRefineExecutor = computed({
  get: () =>
    loopExecutorOption(settingsStore.get('artifacts.refineExecutor') as string)?.id ??
    LOOP_EXECUTOR_IDS.LOCAL_AGENT,
  set: (v: string) => settingsStore.set('artifacts.refineExecutor', v)
})

const artifactRefineAgent = computed({
  get: () => (settingsStore.get('artifacts.refineAgent') as string) ?? '',
  set: (v: string) => settingsStore.set('artifacts.refineAgent', v)
})

// ── Speech (TTS) ──────────────────────────────────────────────────────────────

const chatSpeechEnabled = computed({
  get: () => settingsStore.get('chat.speech.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('chat.speech.enabled', v)
})

const chatSpeechTtsEnabled = computed({
  get: () => settingsStore.get('chat.speech.tts.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('chat.speech.tts.enabled', v)
})

const chatSpeechTtsProvider = computed({
  get: () => settingsStore.get('chat.speech.tts.provider') as 'system' | 'piper',
  set: (v: 'system' | 'piper') => settingsStore.set('chat.speech.tts.provider', v)
})

// reka-ui's SelectItem forbids an empty-string value (it's reserved for "cleared"),
// so the "Default" option uses this sentinel and maps to/from the stored empty string.
const DEFAULT_VOICE = '__default__'

const chatSpeechTtsVoice = computed({
  get: () => {
    const stored = settingsStore.get('chat.speech.tts.voice') as string
    return stored === '' ? DEFAULT_VOICE : stored
  },
  set: (v: string) => settingsStore.set('chat.speech.tts.voice', v === DEFAULT_VOICE ? '' : v)
})

const chatSpeechTtsRate = computed({
  get: () => settingsStore.get('chat.speech.tts.rate') as number,
  // USlider emits the value as a single-element array ([0.85]); unwrap to a scalar
  // before persisting so the schema's number validator accepts it.
  set: (v: number | number[]) =>
    settingsStore.set('chat.speech.tts.rate', Array.isArray(v) ? v[0] : v)
})

const ttsProviderItems = computed(() => {
  const piperOk = capStore.isAvailable('speech.piper')
  return [
    {
      label: piperOk ? 'Piper (offline, bundled)' : 'Piper — not found',
      value: 'piper',
      disabled: !piperOk
    },
    { label: 'System (OS voices)', value: 'system' }
  ]
})

// If the bundled engine is missing, don't leave the persisted selection pointed
// at a disabled provider — fall back to the always-available system provider.
watch(
  () => capStore.isAvailable('speech.piper'),
  (ok) => {
    if (!ok && chatSpeechTtsProvider.value === 'piper') chatSpeechTtsProvider.value = 'system'
  },
  { immediate: true }
)

const { listVoices } = useSpeech()
const voiceItems = ref<Array<{ label: string; value: string }>>([
  { label: 'Default', value: DEFAULT_VOICE }
])

async function refreshVoices(): Promise<void> {
  try {
    const voices = await listVoices()
    voiceItems.value = [
      { label: 'Default', value: DEFAULT_VOICE },
      ...voices.map((v) => ({ label: v.lang ? `${v.label} (${v.lang})` : v.label, value: v.id }))
    ]
  } catch {
    voiceItems.value = [{ label: 'Default', value: DEFAULT_VOICE }]
  }
}

watch(chatSpeechTtsProvider, refreshVoices, { immediate: true })

// ── Speech (STT / dictation) ────────────────────────────────────────────────

const chatSpeechSttEnabled = computed({
  get: () => settingsStore.get('chat.speech.stt.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('chat.speech.stt.enabled', v)
})

const chatSpeechSttProvider = computed({
  get: () => settingsStore.get('chat.speech.stt.provider') as 'system' | 'whisper',
  set: (v: 'system' | 'whisper') => settingsStore.set('chat.speech.stt.provider', v)
})

const chatSpeechSttModel = computed({
  get: () => settingsStore.get('chat.speech.stt.model') as string,
  set: (v: string) => settingsStore.set('chat.speech.stt.model', v)
})

const chatSpeechSttLanguage = computed({
  get: () => settingsStore.get('chat.speech.stt.language') as string,
  set: (v: string) => settingsStore.set('chat.speech.stt.language', v || 'auto')
})

const chatSpeechSttBinaryPath = computed({
  get: () => settingsStore.get('chat.speech.stt.binaryPath') as string,
  set: (v: string) => settingsStore.set('chat.speech.stt.binaryPath', v)
})

const chatSpeechSttModelPath = computed({
  get: () => settingsStore.get('chat.speech.stt.modelPath') as string,
  set: (v: string) => settingsStore.set('chat.speech.stt.modelPath', v)
})

const sttProviderItems = computed(() => {
  const whisperOk = capStore.isAvailable('speech.whisper')
  return [
    {
      label: whisperOk ? 'Whisper (offline, bundled)' : 'Whisper — not found',
      value: 'whisper',
      disabled: !whisperOk
    },
    { label: 'System (experimental)', value: 'system' }
  ]
})

watch(
  () => capStore.isAvailable('speech.whisper'),
  (ok) => {
    if (!ok && chatSpeechSttProvider.value === 'whisper') chatSpeechSttProvider.value = 'system'
  },
  { immediate: true }
)

const sttModelItems = [
  { label: 'Tiny (multilingual, ~78 MB)', value: 'tiny' },
  { label: 'Tiny — English (~78 MB)', value: 'tiny.en' },
  { label: 'Base (multilingual, ~148 MB)', value: 'base' },
  { label: 'Base — English (~148 MB)', value: 'base.en' },
  { label: 'Small (multilingual, ~488 MB)', value: 'small' },
  { label: 'Small — English (~488 MB)', value: 'small.en' }
]

const stt = useSpeechToText()

const modelStatusText = computed(() => {
  if (stt.state.status === 'installing' && stt.state.install) {
    const { received, total, fraction } = stt.state.install
    if (fraction >= 0) {
      const mb = (n: number): string => (n / 1024 / 1024).toFixed(0)
      return `Downloading model… ${mb(received)} / ${mb(total)} MB (${Math.round(fraction * 100)}%)`
    }
    return 'Downloading model…'
  }
  if (stt.state.status === 'error' && stt.state.error) return stt.state.error
  return ''
})

async function downloadModel(): Promise<void> {
  try {
    await stt.ensureModelInstalled()
  } catch {
    /* surfaced via modelStatusText */
  }
}
</script>
