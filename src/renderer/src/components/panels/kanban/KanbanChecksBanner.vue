<template>
  <UAlert
    v-if="suggestion"
    color="neutral"
    variant="subtle"
    orientation="horizontal"
    icon="i-lucide-list-checks"
    title="Set up checks"
    description="Run this project's typecheck, lint and tests before a card reaches review. Adds a Verify column to the board."
    :actions="[
      { label: 'Set up checks', size: 'xs', onClick: () => (previewOpen = true) },
      { label: 'Not now', size: 'xs', color: 'neutral', variant: 'ghost', onClick: dismiss }
    ]"
    class="rounded-none border-b border-default"
  />
  <UModal
    v-model:open="previewOpen"
    title="Set up checks"
    description="Kleron writes this file to .kleron/checks.json. It is tracked, so commit it with the project."
  >
    <template #body>
      <pre
        class="type-supporting font-mono text-default bg-elevated rounded-md p-3 overflow-auto max-h-80"
        >{{ suggestion?.text }}</pre>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2 w-full">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="previewOpen = false"
        />
        <UButton
          label="Write checks.json"
          :loading="writing"
          @click="accept"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * The board's one-time "Set up checks" offer (WS43-3, spec-spec-to-ship K24).
 * Main decides whether there is anything to offer (no checks.json, typecheck,
 * lint or test tooling in the project root, `kanban.suggestChecks` on, not
 * dismissed for this project); accepting writes the previewed file and the Verify column appears.
 */
import { ref, watch } from 'vue'
import type { ChecksSuggestion } from '@shared/checks'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()

const suggestion = ref<ChecksSuggestion | null>(null)
const previewOpen = ref(false)
const writing = ref(false)

async function loadSuggestion(): Promise<void> {
  try {
    suggestion.value = await window.api.kanbanGetChecksSuggestion()
  } catch {
    // The banner is an offer, not a user action: a failed probe just hides it.
    // Main records the handler failure centrally (ipc:handler-failed).
    suggestion.value = null
  }
}

// Re-ask when the file appears or goes away, or the setting flips.
watch(
  () => [kanban.snapshot?.checks.status, settingsStore.get('kanban.suggestChecks')] as const,
  ([status, enabled]) => {
    if (status === 'missing' && enabled) void loadSuggestion()
    else suggestion.value = null
  },
  { immediate: true }
)

async function accept(): Promise<void> {
  writing.value = true
  try {
    await kanban.setUpChecks()
    previewOpen.value = false
    suggestion.value = null
  } catch (error) {
    notifyError({
      title: "Couldn't write .kleron/checks.json",
      error,
      description: 'Check that the project folder is writable, then try again.'
    })
  } finally {
    writing.value = false
  }
}

async function dismiss(): Promise<void> {
  try {
    await window.api.kanbanDismissChecksSuggestion()
    suggestion.value = null
  } catch (error) {
    notifyError({ title: "Couldn't dismiss the checks suggestion", error })
  }
}
</script>
