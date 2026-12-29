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
            aria-label="Remote control URL"
            :model-value="url"
            readonly
            class="flex-1 font-mono text-xs"
          />
          <IconButton
            label="Copy URL"
            icon="i-tabler-copy"
            size="sm"
            variant="soft"
            color="neutral"
            @click="copyUrl"
          />
          <IconButton
            label="Open in browser"
            icon="i-tabler-external-link"
            size="sm"
            variant="soft"
            color="neutral"
            @click="openUrl"
          />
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
import IconButton from '@renderer/components/shared/IconButton.vue'
import { ref, watch } from 'vue'
import { isLightColorMode } from '@renderer/codemirror/theme/selection'
import { resolvedColorMode } from '@renderer/composables/useThemeSync'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import { drawQrCode } from '@renderer/utils/qrCode'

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
    // Wait 50 ms for the canvas to be mounted.
    await new Promise((r) => setTimeout(r, 50))
    if (qrCanvas.value) {
      // raw-colour-ok: pure black/white ink on a clear ground keeps the QR scannable.
      const ink = isLightColorMode() ? '#000000' : '#ffffff'
      try {
        drawQrCode(qrCanvas.value, urlValue, { size: 240, ink })
      } catch (error) {
        notifyError({
          title: "Couldn't draw the QR code",
          description: 'Copy the URL below and open it on your phone instead.',
          error
        })
      }
    }
  }
)

async function copyUrl(): Promise<void> {
  const success = await copyToClipboard(props.url)
  if (success) {
    toast.add({ title: 'URL copied', color: 'success', icon: 'i-tabler-check' })
  } else {
    notifyError({
      title: "Couldn't copy the URL",
      description: 'Select it in the field and copy it from there.'
    })
  }
}

function openUrl(): void {
  window.open(props.url, '_blank')
}
</script>
