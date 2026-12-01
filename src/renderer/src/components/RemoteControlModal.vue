<template>
  <UModal
    :open="open"
    title="Remote Control Session"
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <div class="flex flex-col items-center gap-4">
        <p class="text-sm text-muted">
          Scan with your phone or open the URL to control this session from the Claude app.
        </p>
        <canvas
          ref="qrCanvas"
          class="rounded-lg"
        />
        <div class="flex items-center gap-2 w-full">
          <UInput
            :model-value="url"
            readonly
            class="flex-1 font-mono text-xs"
          />
          <UTooltip text="Copy URL">
            <UButton
              icon="i-lucide-copy"
              size="sm"
              variant="soft"
              color="neutral"
              @click="copyUrl"
            />
          </UTooltip>
          <UTooltip text="Open in browser">
            <UButton
              icon="i-lucide-external-link"
              size="sm"
              variant="soft"
              color="neutral"
              @click="openUrl"
            />
          </UTooltip>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end">
        <UButton
          label="Done"
          @click="$emit('update:open', false)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import QRCode from 'qrcode'
import { isLightColorMode } from '@renderer/codemirror/theme/selection'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { copyToClipboard } from '@renderer/utils/clipboard'

const props = defineProps<{
  open: boolean
  url: string
}>()

defineEmits<{
  'update:open': [value: boolean]
}>()

const qrCanvas = ref<HTMLCanvasElement | null>(null)
const toast = useToast()

watch(
  () => [props.open, props.url, resolvedColorMode.value] as const,
  async ([isOpen, urlValue]) => {
    if (!isOpen || !urlValue) return
    // Wait a tick for the canvas to be mounted
    await new Promise((r) => setTimeout(r, 50))
    if (qrCanvas.value) {
      // raw-colour-ok: pure black/white ink on a clear ground keeps the QR scannable.
      const ink = isLightColorMode() ? '#000000FF' : '#ffffffFF'
      await QRCode.toCanvas(qrCanvas.value, urlValue, {
        width: 240,
        margin: 2,
        color: { dark: ink, light: '#00000000' } // raw-colour-ok: transparent ground
      })
    }
  }
)

async function copyUrl(): Promise<void> {
  const success = await copyToClipboard(props.url)
  if (success) {
    toast.add({ title: 'URL copied', color: 'success', icon: 'i-lucide-check' })
  }
}

function openUrl(): void {
  window.open(props.url, '_blank')
}
</script>
