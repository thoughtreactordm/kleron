<template>
  <UModal
    title="Trust this folder for Muse?"
    :ui="{ footer: 'justify-end' }"
  >
    <template #body>
      <div class="space-y-3 text-sm text-default">
        <p class="break-all font-mono text-xs text-highlighted">{{ folder }}</p>
        <p>
          Kleron will pass <code class="font-mono text-xs">--trust-workspace</code> to Muse for its
          chats in this folder and its git worktrees, so Muse can use Kleron's tools there.
        </p>
        <p>
          Muse will also load any skills, rules and
          <code class="font-mono text-xs">.mcp.json</code> servers it finds there. Trust it only if
          you trust what's in it.
        </p>
        <p class="text-muted">
          Muse's own settings are not changed. You can take this back in Settings → Providers →
          Muse.
        </p>
      </div>
    </template>
    <template #footer>
      <UButton
        variant="ghost"
        color="neutral"
        label="Cancel"
        @click="emit('close', false)"
      />
      <UButton
        label="Trust folder"
        icon="i-tabler-shield-check"
        @click="emit('close', true)"
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
defineProps<{ folder: string }>()

const emit = defineEmits<{ close: [confirmed: boolean] }>()
</script>
