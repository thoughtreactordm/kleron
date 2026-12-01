<template>
  <!-- Raise the squad's weekly allowance (U18): from a spend ask in Needs you,
       and from the Squad box's spent banner. The default slot is the trigger. -->
  <UPopover v-model:open="open">
    <slot />
    <template #content>
      <div class="flex w-56 flex-col gap-2 p-3">
        <span class="text-xs text-muted">{{ editor.label }}</span>
        <UInputNumber
          v-model="allowance"
          v-bind="editor.bounds"
          size="sm"
          :format-options="editor.format"
        />
        <UButton
          label="Raise"
          size="xs"
          color="primary"
          block
          :disabled="allowanceValue(allowance) <= current"
          @click="raise"
        />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import {
  ALLOWANCE_KEY,
  allowanceValue,
  useSquadAllowance
} from '@renderer/composables/useSquadAllowance'

const settings = useSettingsStore()
const open = ref(false)
const editor = useSquadAllowance()
const current = computed(() => settings.get(ALLOWANCE_KEY))
const allowance = ref<number | null>(0)

watch(open, (isOpen) => {
  if (isOpen) allowance.value = current.value + 5
})

async function raise(): Promise<void> {
  open.value = false
  // Main pumps the squad on a raise: the jobs it held start once nothing else does.
  await editor.set(allowance.value, "Couldn't raise the allowance")
}
</script>
