<template>
  <UModal
    title="Next Handoff Context Preview"
    description="Inspect the exact context block Kleron would inject on the next mid-chat agent handoff."
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <UAlert
          v-if="!handoffEnabled"
          color="info"
          variant="subtle"
          icon="i-tabler-info-circle"
          title="Automatic mid-chat handoff is turned off"
          description="You can still preview what would be carried over. Turn it back on in Settings → Chat → Agent Handoff."
        />

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5 text-xs text-muted">
            <span v-if="targetAgent">
              Target: <span class="font-medium text-default">{{ targetAgent.label }}</span>
            </span>
            <UBadge
              v-if="result"
              :label="handoffModeLabel(result.mode)"
              color="neutral"
              variant="soft"
              size="xs"
              class="font-mono"
            />
            <UBadge
              v-if="result && result.turnsIncluded > 0"
              :label="`${result.turnsIncluded} ${result.turnsIncluded === 1 ? 'turn' : 'turns'}`"
              color="neutral"
              variant="outline"
              size="xs"
              class="font-mono"
            />
            <UBadge
              v-if="result && result.estimatedTokens > 0"
              :label="`~${formatApproxTokens(result.estimatedTokens)} tokens`"
              color="neutral"
              variant="outline"
              size="xs"
              class="font-mono"
            />
            <UBadge
              v-if="result?.usedCheckpoint"
              label="from checkpoint"
              color="neutral"
              variant="outline"
              size="xs"
              class="font-mono"
            />
            <UBadge
              v-if="result?.degraded"
              label="degraded"
              color="warning"
              variant="soft"
              size="xs"
              class="font-mono"
            />
          </div>

          <UTabs
            v-model="selectedMode"
            :items="modeItems"
            :content="false"
            size="xs"
            :disabled="loading"
          />
        </div>

        <UAlert
          v-if="result?.warning && !loading"
          color="warning"
          variant="subtle"
          icon="i-tabler-alert-triangle"
          :title="
            result.degraded ? 'Summarization fell back to truncated transcript' : 'Handoff notice'
          "
          :description="result.warning"
        />

        <div
          v-if="loading"
          class="flex h-72 items-center justify-center gap-2 rounded-md border border-default text-sm text-muted"
        >
          <UIcon
            name="i-tabler-loader-2"
            class="size-4 animate-spin"
          />
          Building handoff context…
        </div>

        <UAlert
          v-else-if="loadError"
          color="error"
          variant="subtle"
          icon="i-tabler-alert-circle"
          title="Couldn't build handoff context"
          :description="loadError"
          :actions="[
            {
              label: 'Retry',
              icon: 'i-tabler-refresh',
              color: 'error',
              variant: 'soft',
              onClick: () => void loadPreview()
            }
          ]"
        />

        <div
          v-else-if="unavailableReason"
          class="flex h-48 flex-col items-center justify-center gap-2 rounded-md border border-default bg-elevated/30 px-6 text-center text-sm text-muted"
        >
          <UIcon
            name="i-tabler-arrows-exchange"
            class="size-5 text-dimmed"
          />
          <p>{{ unavailableReason }}</p>
        </div>

        <div
          v-else-if="!result || !result.prefix"
          class="flex h-48 flex-col items-center justify-center gap-2 rounded-md border border-default bg-elevated/30 px-6 text-center text-sm text-muted"
        >
          <UIcon
            name="i-tabler-messages-off"
            class="size-5 text-dimmed"
          />
          <p>Nothing to inject — this conversation has no prior turns to carry over yet.</p>
        </div>

        <pre
          v-else
          class="max-h-96 overflow-auto rounded-md border border-default bg-elevated/40 p-3 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-default"
          >{{ result.prefix }}</pre>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <UButton
            label="Refresh"
            icon="i-tabler-refresh"
            color="neutral"
            variant="ghost"
            size="sm"
            :disabled="loading || Boolean(unavailableReason)"
            @click="loadPreview"
          />
          <UButton
            v-if="result?.prefix"
            :label="copied ? 'Copied' : 'Copy payload'"
            :icon="copied ? 'i-tabler-check' : 'i-tabler-copy'"
            color="neutral"
            variant="ghost"
            size="sm"
            :disabled="loading"
            @click="copyPayload"
          />
        </div>
        <UButton
          label="Close"
          color="neutral"
          variant="soft"
          size="sm"
          @click="emit('close')"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import type { BuildHandoffResult, HandoffModeSetting } from '@shared/chatHandoff'
import { errorMessage } from '@shared/errorStrategy'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { formatApproxTokens, handoffModeLabel } from '@renderer/utils/handoff'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  conversationId: string
}>()

const emit = defineEmits<{
  close: []
}>()

type PreviewModeTab = 'default' | HandoffModeSetting

const chatStore = useChatStore()
const settingsStore = useSettingsStore()

const handoffEnabled = computed(() => settingsStore.get('chat.handoff.enabled') !== false)
const targetAgent = computed(() => chatStore.agentConfigFor(props.conversationId))
const session = computed(() => chatStore.getChatSessionFor(props.conversationId))

const modeItems: TabsItem[] = [
  { label: 'Default', value: 'default' },
  { label: 'Auto', value: 'auto' },
  { label: 'Verbatim', value: 'verbatim' },
  { label: 'Summary', value: 'summary' }
]

const selectedMode = ref<PreviewModeTab>('default')
const loading = ref(false)
const loadError = ref<string | null>(null)
const unavailableReason = ref<string | null>(null)
const result = ref<BuildHandoffResult | null>(null)
const copied = ref(false)

async function loadPreview(): Promise<void> {
  loadError.value = null
  unavailableReason.value = null

  if (typeof window.api?.chatBuildHandoffContext !== 'function') {
    unavailableReason.value = 'Handoff context preview is not available in this session.'
    result.value = null
    return
  }

  const agent = targetAgent.value
  if (!agent?.brand) {
    unavailableReason.value = 'Select an agent in the composer to preview its handoff context.'
    result.value = null
    return
  }

  const sessionIds = session.value.sessionIds ?? {}
  const targetHasSession = Boolean(sessionIds[agent.brand])
  const sinceMessageId = targetHasSession ? sessionIds[`${agent.brand}SyncedMsgId`] : undefined
  const modeOverride: HandoffModeSetting | undefined =
    selectedMode.value === 'default' ? undefined : selectedMode.value

  loading.value = true
  try {
    result.value = await window.api.chatBuildHandoffContext({
      conversationId: props.conversationId,
      targetBrand: agent.brand,
      ...(agent.model && { targetModel: agent.model }),
      targetAgentLabel: agent.label,
      ...(agent.capability?.contextWindowTokens && {
        targetContextLimit: agent.capability.contextWindowTokens
      }),
      ...(sinceMessageId && { sinceMessageId }),
      ...(modeOverride && { modeOverride })
    })
  } catch (err) {
    result.value = null
    loadError.value = errorMessage(err)
    notifyError({
      title: "Couldn't preview handoff context",
      error: err,
      actions: [{ label: 'Retry', icon: 'i-tabler-refresh', onClick: () => void loadPreview() }]
    })
  } finally {
    loading.value = false
  }
}

async function copyPayload(): Promise<void> {
  const text = result.value?.prefix
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1500)
  } catch (err) {
    notifyError({ title: "Couldn't copy handoff payload", error: err })
  }
}

watch(selectedMode, () => {
  void loadPreview()
})

onMounted(() => {
  void loadPreview()
})
</script>
