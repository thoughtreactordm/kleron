<template>
  <p
    v-if="trusted"
    role="status"
    class="flex items-center gap-1.5 text-xs text-default"
  >
    <UIcon
      name="i-tabler-shield-check"
      class="size-4 shrink-0 text-success"
    />
    This folder is trusted. Muse can use Kleron's tools from the message after this.
  </p>
  <UButton
    v-else
    label="Trust this folder for Muse"
    icon="i-tabler-shield-check"
    size="xs"
    color="neutral"
    variant="outline"
    :disabled="disabled"
    :loading="saving"
    @click="ask"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useMuseTrust } from '@renderer/composables/useMuseTrust'

const props = defineProps<{ conversationId: string; folder: string; disabled?: boolean }>()

const { trustedFolders, requestTrust } = useMuseTrust()
const saving = ref(false)
const trusted = computed(() => trustedFolders.value.includes(props.folder))

async function ask(): Promise<void> {
  saving.value = true
  await requestTrust(props.conversationId, props.folder)
  saving.value = false
}
</script>
