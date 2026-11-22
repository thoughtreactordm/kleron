<template>
  <!-- Raise the squad's weekly allowance (U18): from a spend ask in Needs you,
       and from the Squad box's spent banner. The default slot is the trigger. -->
  <UPopover v-model:open="open">
    <slot />
    <template #content>
      <div class="flex w-56 flex-col gap-2 p-3">
        <span class="text-xs text-muted">The squad's weekly allowance</span>
        <UInputNumber
          v-model="allowance"
          :min="0"
          :step="1"
          size="sm"
          :format-options="{ style: 'currency', currency: 'USD' }"
        />
        <UButton
          label="Raise"
          size="xs"
          color="primary"
          block
          :disabled="allowance <= current"
          @click="raise"
        />
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'

const settings = useSettingsStore()
const open = ref(false)
const current = computed(() => settings.get('familiar.squad.allowanceUsdPerWeek'))
const allowance = ref(0)

watch(open, (isOpen) => {
  if (isOpen) allowance.value = current.value + 5
})

async function raise(): Promise<void> {
  open.value = false
  // Main pumps the squad on a raise: the jobs it held start once nothing else does.
  try {
    await settings.set('familiar.squad.allowanceUsdPerWeek', allowance.value)
  } catch (error) {
    notifyError({ title: "Couldn't raise the allowance", error })
  }
}
</script>
