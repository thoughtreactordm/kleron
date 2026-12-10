<template>
  <UModal
    title="Unlink Dev Widget"
    description="Disconnect a linked dev widget and stop watching its build folder."
  >
    <template #body>
      <UEmpty
        v-if="links.length === 0"
        variant="naked"
        icon="i-lucide-unlink"
        title="No dev widgets linked"
        description="Use “Widgets: Link Dev Widget…” to link a watched build folder or Vite HMR server."
      />
      <div
        v-else
        class="divide-y divide-default"
      >
        <div
          v-for="link in links"
          :key="link.id"
          class="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate font-medium text-sm">{{ link.name }}</span>
              <UBadge
                :label="link.mode === 'vite' ? 'HMR' : 'DEV'"
                color="info"
                variant="subtle"
                size="xs"
              />
            </div>
            <p class="truncate text-xs text-muted">
              {{ link.mode === 'vite' ? link.devServerUrl : link.dir }}
            </p>
          </div>
          <UButton
            icon="i-lucide-unlink"
            label="Unlink"
            color="neutral"
            variant="outline"
            size="xs"
            :loading="unlinkingId === link.id"
            :disabled="unlinkingId !== null"
            @click="unlink(link.id)"
          />
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end">
        <UButton
          variant="ghost"
          color="neutral"
          label="Close"
          @click="emit('close', null)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { WidgetDevLink } from '@shared/widgets'
import { useWidgetStore } from '@renderer/stores/widgets'

const emit = defineEmits<{
  close: [unlinkedId: string | null]
}>()

const widgetStore = useWidgetStore()
const unlinkingId = ref<string | null>(null)

const links = computed<WidgetDevLink[]>(() => {
  const byId = new Map<string, WidgetDevLink>()
  for (const w of widgetStore.allWidgets) {
    if (w.devLink) byId.set(w.devLink.id, w.devLink)
  }
  for (const s of widgetStore.skipped) {
    if (s.devLink && !byId.has(s.devLink.id)) byId.set(s.devLink.id, s.devLink)
  }
  return [...byId.values()]
})

async function unlink(id: string): Promise<void> {
  unlinkingId.value = id
  try {
    const ok = await widgetStore.unlinkDevWidget(id)
    if (ok && links.value.length === 0) emit('close', id)
  } finally {
    unlinkingId.value = null
  }
}
</script>
