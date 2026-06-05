<template>
  <SettingsSection
    label="Chat"
    description="Default model and behavior for the Chat view."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('chat.defaultModel')"
        label="Default Chat Model"
        description="The agent pre-selected when opening a new chat session."
      >
        <USelect
          v-model="chatDefaultModel"
          :items="chatModelItems"
          value-key="value"
          class="w-64"
        />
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
        label="Fresh Mode"
        description="Every send creates a new conversation. Useful for one-off questions where you don't want to keep the thread."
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
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useSpeech } from '@renderer/composables/useSpeech'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()
const { agents } = useAgentConfig()

const chatModelItems = computed(() => agents.value.map((a) => ({ label: a.label, value: a.id })))

const chatDefaultModel = computed({
  get: () => settingsStore.get('chat.defaultModel') as string,
  set: (v: string) => settingsStore.set('chat.defaultModel', v)
})

const chatShowThinkingBlocks = computed({
  get: () => settingsStore.get('chat.showThinkingBlocks') as boolean,
  set: (v: boolean) => settingsStore.set('chat.showThinkingBlocks', v)
})

const chatFreshMode = computed({
  get: () => settingsStore.get('chat.freshMode') as boolean,
  set: (v: boolean) => settingsStore.set('chat.freshMode', v)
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

const ttsProviderItems = [
  { label: 'Piper (offline, bundled)', value: 'piper' },
  { label: 'System (OS voices)', value: 'system' }
]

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
</script>
