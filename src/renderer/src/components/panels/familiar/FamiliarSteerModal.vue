<template>
  <UModal title="Steer this run">
    <template #body>
      <div class="space-y-3">
        <p class="text-sm text-default">
          The run gets this as your instruction. It changes what the run does, not what it may do:
          outward actions still need your approval.
        </p>
        <UFormField label="Instruction">
          <UTextarea
            v-model="text"
            :rows="3"
            :maxlength="STEER_MAX_CHARS"
            autoresize
            autofocus
            placeholder="Skip the refactor; just fix the failing test and commit."
            class="w-full"
          />
        </UFormField>
        <UCheckbox
          v-if="running"
          v-model="interrupt"
          label="Interrupt the current turn"
          description="Otherwise the run takes it when its current turn ends."
        />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          label="Send"
          icon="i-lucide-send"
          :disabled="!text.trim()"
          @click="emit('close', { text: text.trim(), interrupt: running && interrupt })"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/** An owner instruction for a run, opened through `useOverlay`; closes with it, or null. */
import { ref } from 'vue'
import { STEER_MAX_CHARS } from '@shared/familiar/types'

defineProps<{
  /** The run is mid-turn, so the instruction can cut the turn short. */
  running: boolean
}>()

const emit = defineEmits<{
  close: [steer: { text: string; interrupt: boolean } | null]
}>()

const text = ref('')
const interrupt = ref(false)
</script>
