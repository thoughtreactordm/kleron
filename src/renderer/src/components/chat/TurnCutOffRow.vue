<template>
  <!-- A turn that something other than Stop ended: why, and a way to pick it up again. -->
  <div class="chat-msg-root flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
    <p class="flex min-w-0 items-start gap-1.5 text-sm text-muted">
      <UIcon
        name="i-tabler-plug-connected-x"
        class="mt-0.5 size-4 shrink-0 text-warning"
      />
      <span>{{ text }}</span>
    </p>
    <template v-if="wait">
      <span class="text-sm tabular-nums text-default">Continuing in {{ secondsLeft }} s</span>
      <UButton
        label="Cancel"
        size="xs"
        color="neutral"
        variant="soft"
        @click="wait.cancel()"
      />
    </template>
    <UButton
      v-if="canContinue"
      label="Continue"
      icon="i-tabler-player-play"
      size="xs"
      color="primary"
      variant="soft"
      :loading="sending"
      @click="resume"
    />
    <UTooltip
      v-if="offersAutoContinue"
      :text="autoContinueTooltip"
    >
      <USwitch
        v-model="autoContinue"
        label="Do this by itself in this chat"
        size="sm"
      />
    </UTooltip>
    <UButton
      v-if="canContinue && lost.length && !confirmingRerun"
      ref="rerunButton"
      :label="rerunLabel"
      icon="i-tabler-refresh"
      size="xs"
      color="neutral"
      variant="soft"
      :loading="rerunning"
      @click="onRunLostAgainClick"
    />
    <RunAgainConfirm
      v-if="confirmingRerun"
      class="basis-full rounded-lg border border-warning/40 bg-warning/5 px-3 py-2"
      :count="plan.count"
      :started="plan.started"
      :label="rerunLabel"
      @cancel="cancelRerun"
      @confirm="runLostAgain"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import type { SessionStopReason } from '@shared/sessionStop'
import { modeAtLeast } from '@shared/settings/modes'
import { cutOffText } from '@shared/turnCutOff'
import {
  AUTO_CONTINUE_LIMIT,
  AUTO_CONTINUE_WAIT_MS,
  autoContinueRefusalText,
  type AutoContinueRefusal
} from '@shared/autoContinue'
import { autoContinueWait, switchAutoContinue } from '@renderer/composables/useAutoContinue'
import { useSharedNowWhile } from '@renderer/composables/useSubagentStatus'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import RunAgainConfirm from './RunAgainConfirm.vue'

const props = defineProps<{
  reason: SessionStopReason
  messageId: string
  notContinued?: AutoContinueRefusal
}>()

const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const backgroundTasks = useBackgroundTasksStore()
const { conversationId } = useChatConversation()
const { continueTurn } = useChatSend()
const { remote = false } = useChatEmbed()

/** Only the newest row offers Continue; a chat that has moved on just keeps the reason. */
const isLatest = computed(() => chatStore.cutOffFor(conversationId.value)?.id === props.messageId)
const canContinue = computed(
  () => isLatest.value && !!conversationId.value && !chatStore.isReadOnlyFor(conversationId.value)
)

/** Delegates that ended with Kleron. Each card says how far its job was. */
const lost = computed(() =>
  isLatest.value ? backgroundTasks.lostDelegates(conversationId.value) : []
)
const rerunning = ref(false)
const confirmingRerun = ref(false)
const rerunButton = useTemplateRef<{ $el: HTMLElement }>('rerunButton')
const plan = computed(() => backgroundTasks.rerunPlan(conversationId.value, lost.value))
const rerunLabel = computed(() =>
  plan.value.count === 1 ? 'Run 1 delegate again' : `Run ${plan.value.count} delegates again`
)
// What it asks about is no longer true, for example after Continue or a rerun from a card.
watch([canContinue, () => lost.value.join()], () => {
  confirmingRerun.value = false
})
function onRunLostAgainClick(): void {
  const convId = conversationId.value
  if (!convId || rerunning.value) return
  if (plan.value.started > 0) {
    confirmingRerun.value = true
    return
  }
  void runLostAgain()
}
/** The button comes back when the question goes, so the keyboard focus returns to it. */
function cancelRerun(): void {
  confirmingRerun.value = false
  void nextTick(() => rerunButton.value?.$el.focus())
}
async function runLostAgain(): Promise<void> {
  const convId = conversationId.value
  if (!convId || rerunning.value) return
  rerunning.value = true
  confirmingRerun.value = false
  await backgroundTasks.runAgain(convId, lost.value, { skipConfirm: true })
  rerunning.value = false
}

const text = computed(() => {
  const reason = cutOffText(props.reason)
  if (!isLatest.value) return reason
  const { running, queued } = backgroundTasks.delegateCounts(conversationId.value)
  const open = running + queued
  return [
    reason,
    open && `${open} ${open === 1 ? 'delegate is' : 'delegates are'} still running.`,
    autoContinueRefusalText(props.notContinued)
  ]
    .filter(Boolean)
    .join(' ')
})

const wait = computed(() => autoContinueWait(conversationId.value, props.messageId))
const now = useSharedNowWhile(() => !!wait.value)
// The shared clock is up to a second behind, so the first tick would show one second too many.
const secondsLeft = computed(() => {
  if (!wait.value) return 0
  const left = Math.min(wait.value.sendsAt - now.value, AUTO_CONTINUE_WAIT_MS)
  return Math.max(0, Math.ceil(left / 1000))
})

const autoContinue = computed<boolean>({
  get: () => chatStore.autoContinueFor(conversationId.value),
  set: (on) => switchAutoContinue(conversationId.value, on)
})
/** Only under an ending that Kleron can continue: the other rows would promise too much. */
const offersAutoContinue = computed(
  () =>
    !remote &&
    canContinue.value &&
    (props.reason === 'error-reap' || props.reason === 'worktree-lost') &&
    (autoContinue.value ||
      settingsStore.mode === 'unset' ||
      modeAtLeast(settingsStore.mode, 'nimble'))
)
const autoContinueTooltip = `From the next time on, if the agent's process dies mid-turn, Kleron continues it, up to ${AUTO_CONTINUE_LIMIT} times in a row. Uses quota with nobody there.`

const sending = ref(false)
async function resume(): Promise<void> {
  const convId = conversationId.value
  if (!convId || sending.value) return
  sending.value = true
  try {
    await continueTurn(convId, props.reason)
  } catch (error) {
    notifyError({ title: "Couldn't continue the turn", error })
  } finally {
    sending.value = false
  }
}
</script>
