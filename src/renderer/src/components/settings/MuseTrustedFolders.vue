<template>
  <p
    v-if="trustedFolders.length === 0"
    class="text-xs text-muted"
  >
    None yet. When a Muse chat can't use Kleron's tools in a folder, its warning has a button to
    trust it.
  </p>
  <ul
    v-else
    class="fx-card w-full divide-y divide-default rounded-lg ring ring-default"
  >
    <li
      v-for="folder in trustedFolders"
      :key="folder"
      class="flex items-center gap-3 px-3 py-2"
    >
      <UIcon
        name="i-tabler-folder"
        class="size-4 shrink-0 text-muted"
      />
      <span class="min-w-0 flex-1 break-all text-left font-mono text-xs">{{ folder }}</span>
      <UButton
        label="Stop trusting"
        :aria-label="`Stop trusting ${folder}`"
        icon="i-tabler-shield-off"
        size="xs"
        variant="ghost"
        color="error"
        @click="untrust(folder)"
      />
    </li>
  </ul>
</template>

<script setup lang="ts">
import { useMuseTrust } from '@renderer/composables/useMuseTrust'

const { trustedFolders, untrust } = useMuseTrust()
</script>
