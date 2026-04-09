<template>
  <!--
    The Run / Stop / Restart control for the BUILD view. Until the
    PreviewSessionManager.create + start IPC channels are exposed (next WS-A
    card), Run is a no-op that surfaces a toast. The button still renders so
    the BUILD shell is feature-complete per the card AC.

    Disabled rationale per WS-A OQ#2 (resolved 2026-04-09): Run is NEVER
    blocked by mode. Run is only disabled when there's no devCommand to spawn
    AND `builder.allowManualUrlEntry` is false (manual URL entry isn't wired
    in this card, so for now we disable when devCommand is null).
  -->
  <UButton
    :label="label"
    :icon="icon"
    :color="color"
    :disabled="disabled"
    :loading="loading"
    size="sm"
    @click="onClick"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'

const previewStore = usePreviewSessionsStore()
const toast = useToast()

const support = computed(() => previewStore.currentProjectSupport)
const loading = computed(() => previewStore.isDetecting)

const disabled = computed(() => {
  if (loading.value) return true
  if (!support.value) return true
  // No dev command means we have nothing to spawn from the shell card.
  // The mount card will add manual URL entry as the alternative path.
  return support.value.devCommand === null
})

const label = computed(() => 'Run')
const icon = computed(() => 'i-lucide-play')
const color = computed<'primary' | 'neutral'>(() =>
  support.value?.mode === 'full' ? 'primary' : 'neutral'
)

function onClick(): void {
  // Stub — full lifecycle wiring lands with the mount/CDP card.
  toast.add({
    title: 'Preview lifecycle not yet wired',
    description:
      'The next WS-A card (mount WebContentsView + wire CDP) will hook this button up to PreviewSessionManager.start().',
    icon: 'i-lucide-construction',
    color: 'warning'
  })
}
</script>
