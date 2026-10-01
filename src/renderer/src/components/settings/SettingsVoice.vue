<template>
  <SettingsSection section="voice">
    <div class="space-y-6">
      <UFormField
        v-show="vis('chat.speech.enabled')"
        :label="label('chat.speech.enabled')"
        description="Voice input and output for chat. Local providers keep audio on-device; nothing is sent to the cloud."
      >
        <template #hint>
          <SettingTierBadge setting-key="chat.speech.enabled" />
        </template>
        <USwitch v-model="chatSpeechEnabled" />
      </UFormField>
    </div>

    <div
      v-show="
        anyVis(
          'chat.speech.tts.enabled',
          'chat.speech.tts.provider',
          'chat.speech.tts.voice',
          'chat.speech.tts.rate'
        )
      "
      :class="{ 'opacity-40 pointer-events-none': !chatSpeechEnabled }"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Read Aloud</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.speech.tts.enabled')"
          :label="label('chat.speech.tts.enabled')"
          description="Show a Speak control on assistant messages to play them with the selected voice."
        >
          <USwitch v-model="chatSpeechTtsEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('chat.speech.tts.provider')"
          :label="label('chat.speech.tts.provider')"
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
          v-show="vis('chat.speech.tts.voice')"
          :label="label('chat.speech.tts.voice')"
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
          v-show="vis('chat.speech.tts.rate')"
          :label="label('chat.speech.tts.rate')"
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

    <div
      v-show="
        anyVis(
          'chat.speech.stt.enabled',
          'chat.speech.stt.provider',
          'chat.speech.stt.model',
          'chat.speech.stt.language',
          'chat.speech.stt.binaryPath',
          'chat.speech.stt.modelPath'
        )
      "
      :class="{ 'opacity-40 pointer-events-none': !chatSpeechEnabled }"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Dictation</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('chat.speech.stt.enabled')"
          :label="label('chat.speech.stt.enabled')"
          description="Show a mic button in the chat prompt to dictate messages. Transcripts are inserted for review — never sent automatically."
        >
          <USwitch v-model="chatSpeechSttEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('chat.speech.stt.provider')"
          :label="label('chat.speech.stt.provider')"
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
            v-show="vis('chat.speech.stt.model')"
            :label="label('chat.speech.stt.model')"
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
            v-if="modelStatusText && vis('chat.speech.stt.model')"
            class="text-xs text-muted -mt-4"
          >
            {{ modelStatusText }}
          </p>
        </template>
        <UFormField
          v-show="vis('chat.speech.stt.language')"
          :label="label('chat.speech.stt.language')"
          description="Spoken language. Use 'auto' to detect, or a code like 'en', 'es', 'fr'."
        >
          <UInput
            v-model="chatSpeechSttLanguage"
            placeholder="auto"
            class="w-32"
          />
        </UFormField>
        <template v-if="chatSpeechSttProvider === 'whisper'">
          <UFormField
            v-show="vis('chat.speech.stt.binaryPath')"
            :label="label('chat.speech.stt.binaryPath')"
            description="Optional. Point at your own whisper-cli binary instead of the bundled one."
          >
            <UInput
              v-model="chatSpeechSttBinaryPath"
              placeholder="(bundled)"
              class="w-full"
            />
          </UFormField>
          <UFormField
            v-show="vis('chat.speech.stt.modelPath')"
            :label="label('chat.speech.stt.modelPath')"
            description="Optional. Point at your own GGML model file to skip the managed download."
          >
            <UInput
              v-model="chatSpeechSttModelPath"
              placeholder="(managed download)"
              class="w-full"
            />
          </UFormField>
        </template>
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
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const capStore = useCapabilitiesStore()

const chatSpeechEnabled = computed({
  get: () => settingsStore.get('chat.speech.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('chat.speech.enabled', v)
})

// ── Read aloud (TTS) ──────────────────────────────────────────────────────────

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

// ── Dictation (STT) ───────────────────────────────────────────────────────────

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
