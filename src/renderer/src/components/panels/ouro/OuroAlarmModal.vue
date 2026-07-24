<template>
  <UModal
    :open="open"
    title="Ouro alarm"
    :dismissible="false"
    :ui="{
      content: 'ring-2 ring-error/60',
      header: 'bg-error/10',
      footer: 'justify-end'
    }"
    @update:open="onOpenChange"
  >
    <template #body>
      <div class="flex flex-col gap-3">
        <div class="flex items-start gap-3">
          <div class="flex size-10 shrink-0 items-center justify-center rounded-md bg-error/15">
            <UIcon
              name="i-lucide-siren"
              class="size-5 text-error animate-pulse"
            />
          </div>
          <div class="min-w-0 flex-1">
            <p class="type-item-title text-highlighted">
              {{ title || 'Guard raised an alarm' }}
            </p>
            <p class="mt-1 text-sm text-toned whitespace-pre-wrap break-words">
              {{ reason || 'A loop guard requires your attention.' }}
            </p>
          </div>
        </div>
        <p class="type-micro text-muted">
          Acknowledge to silence the alarm, then approve, reject, or edit to resume the run.
        </p>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Acknowledge"
        color="error"
        variant="solid"
        icon="i-lucide-bell-off"
        @click="emit('dismiss')"
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
defineProps<{
  open: boolean
  title?: string
  reason?: string
}>()

const emit = defineEmits<{
  dismiss: []
}>()

function onOpenChange(next: boolean): void {
  // Dismissible is false — still swallow close attempts (Esc) as acknowledge.
  if (!next) emit('dismiss')
}
</script>
