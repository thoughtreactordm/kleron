<template>
  <UModal
    :open="gateState.open"
    title="This chat has unapplied changes"
    :description="description"
    :dismissible="!gateState.busy"
    :close="!gateState.busy"
    @update:open="(open) => !open && answerLeaveGate('cancel')"
  >
    <template #body>
      <div class="flex flex-col gap-3 text-sm">
        <p class="text-muted">
          The agent's edits are in the chat's isolated worktree, not in your project yet.
        </p>
        <ul class="flex max-h-48 flex-col gap-1 overflow-y-auto">
          <li
            v-for="file in gateState.files"
            :key="file.path"
            class="flex items-center gap-2"
          >
            <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ file.path }}</span>
            <span class="font-mono text-xs text-success">+{{ file.additions }}</span>
            <span class="font-mono text-xs text-error">&minus;{{ file.deletions }}</span>
          </li>
        </ul>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <UButton
          label="Discard"
          color="error"
          variant="ghost"
          icon="i-lucide-trash-2"
          :disabled="gateState.busy"
          @click="answerLeaveGate('discard')"
        />
        <div class="flex gap-2">
          <UButton
            label="Keep for later"
            color="neutral"
            variant="outline"
            :disabled="gateState.busy"
            @click="answerLeaveGate('keep')"
          />
          <UButton
            label="Apply"
            icon="i-lucide-check"
            :loading="gateState.busy"
            @click="answerLeaveGate('apply')"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { answerLeaveGate, gateState } from '@renderer/composables/useLeaveChatGate'

const description = computed(() => {
  const files = gateState.files
  const add = files.reduce((n, f) => n + f.additions, 0)
  const del = files.reduce((n, f) => n + f.deletions, 0)
  const what = `${files.length} file${files.length === 1 ? '' : 's'} changed · +${add} −${del}`
  return gateState.title ? `${gateState.title}: ${what}` : what
})
</script>
