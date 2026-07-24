<template>
  <div
    v-if="gate"
    class="pointer-events-auto w-full max-w-md rounded-md border border-warning/50 bg-elevated/95 p-3 shadow-sm backdrop-blur-sm"
  >
    <div class="flex items-start gap-2 min-w-0">
      <UIcon
        :name="gate.isAlarm ? 'i-lucide-siren' : 'i-lucide-hand'"
        class="mt-0.5 size-4 shrink-0"
        :class="gate.isAlarm ? 'text-error' : 'text-warning'"
      />
      <div class="min-w-0 flex-1">
        <div class="flex items-center gap-2 min-w-0">
          <span class="type-item-title text-highlighted truncate">{{ gate.title }}</span>
          <UBadge
            v-if="gate.verdict"
            size="sm"
            variant="subtle"
            :color="gate.isAlarm ? 'error' : 'warning'"
            class="shrink-0"
          >
            {{ gate.verdict }}
          </UBadge>
        </div>
        <p class="mt-1 type-micro text-toned whitespace-pre-wrap break-words">
          {{ gate.reason }}
        </p>
      </div>
    </div>

    <div
      v-if="showEdit"
      class="mt-2"
    >
      <UTextarea
        v-model="editedText"
        :rows="3"
        autoresize
        class="w-full"
        placeholder="Edited text for continue…"
      />
    </div>

    <p
      v-if="error"
      class="mt-2 type-micro text-error"
    >
      {{ error }}
    </p>

    <div class="mt-3 flex flex-wrap items-center gap-2">
      <UButton
        v-if="allows('approve')"
        size="xs"
        color="success"
        variant="solid"
        icon="i-lucide-check"
        :loading="deciding"
        :disabled="deciding"
        @click="emit('decide', { decision: 'approve' })"
      >
        Approve
      </UButton>
      <UButton
        v-if="allows('reject')"
        size="xs"
        color="error"
        variant="soft"
        icon="i-lucide-x"
        :loading="deciding"
        :disabled="deciding"
        @click="emit('decide', { decision: 'reject' })"
      >
        Reject
      </UButton>
      <UButton
        v-if="allows('edit-and-continue') && !showEdit"
        size="xs"
        color="neutral"
        variant="outline"
        icon="i-lucide-pencil-line"
        :disabled="deciding"
        @click="showEdit = true"
      >
        Edit &amp; continue
      </UButton>
      <UButton
        v-if="allows('edit-and-continue') && showEdit"
        size="xs"
        color="primary"
        variant="solid"
        icon="i-lucide-play"
        :loading="deciding"
        :disabled="deciding"
        @click="emitEdit"
      >
        Continue with edit
      </UButton>
      <UButton
        v-if="showEdit"
        size="xs"
        color="neutral"
        variant="ghost"
        :disabled="deciding"
        @click="showEdit = false"
      >
        Cancel edit
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import type { CheckpointDecision, CheckpointDecisionInput } from '@shared/loop'
import type { CheckpointGateView } from './checkpointUx'

const props = defineProps<{
  gate: CheckpointGateView | null
  deciding?: boolean
  error?: string | null
}>()

const emit = defineEmits<{
  decide: [input: CheckpointDecisionInput]
}>()

const showEdit = ref(false)
const editedText = ref('')

watch(
  () => props.gate?.nodeId,
  () => {
    showEdit.value = false
    editedText.value = props.gate?.editSeed ?? ''
  },
  { immediate: true }
)

function allows(decision: CheckpointDecision): boolean {
  return !!props.gate?.decisions.includes(decision)
}

function emitEdit(): void {
  emit('decide', {
    decision: 'edit-and-continue',
    editedText: editedText.value
  })
}
</script>
