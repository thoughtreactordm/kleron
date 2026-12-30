<template>
  <div
    v-show="showSection"
    class="space-y-2"
    data-custom-css-section
  >
    <h3
      v-if="!props.filter"
      class="type-section-label text-highlighted"
    >
      Custom CSS
    </h3>

    <div class="space-y-1">
      <UFormField
        v-show="vis('theme.customCssEnabled')"
        :label="label('theme.customCssEnabled')"
      >
        <template #description>
          <span class="block">{{ desc('theme.customCssEnabled') }}</span>
          <span class="mt-1 block text-dimmed">
            Run “Theme: Disable Custom CSS (Safe Mode)” from the Command Palette if custom styles
            ever obscure controls.
          </span>
        </template>
        <USwitch
          v-model="customCssEnabled"
          data-custom-css-toggle
        />
      </UFormField>

      <UFormField
        v-show="vis('theme.customCss')"
        :label="label('theme.customCss')"
        :description="cssDescription"
        :error="cssError ?? undefined"
        class="settings-row-stacked"
      >
        <div class="space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <UBadge
                v-if="hasCss && customCssEnabled"
                label="Active"
                color="success"
                variant="subtle"
                size="sm"
                icon="i-tabler-check"
              />
              <UBadge
                v-else-if="hasCss"
                label="Disabled (Safe Mode)"
                color="warning"
                variant="subtle"
                size="sm"
                icon="i-tabler-shield-off"
              />
              <UBadge
                :label="sizeLabel"
                :color="sizeBadgeColor"
                variant="soft"
                size="sm"
                class="tabular-nums"
              />
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              <UButton
                color="neutral"
                variant="soft"
                size="xs"
                icon="i-tabler-file-code-2"
                label="Edit in CodeMirror"
                data-edit-custom-css
                @click="onOpenInEditor"
              />
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                icon="i-tabler-rotate"
                label="Reset CSS"
                :disabled="!hasCss"
                data-reset-custom-css
                @click="onResetCss"
              />
            </div>
          </div>

          <UTextarea
            :model-value="draftCss"
            :rows="6"
            autoresize
            :maxrows="16"
            spellcheck="false"
            aria-label="Custom CSS"
            placeholder="/* Applied after base theme tokens and Polish */&#10;:root {&#10;  /* --ui-radius: 0.5rem; */&#10;}"
            class="w-full"
            :ui="{ base: 'font-mono text-xs' }"
            data-custom-css-input
            @update:model-value="onDraftUpdate"
          />
        </div>
      </UFormField>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { MAX_THEME_CSS_BYTES, utf8ByteLength, validateThemeCss } from '@shared/theme'
import { useCustomThemesStore } from '@renderer/stores/customThemes'
import { useSettingsStore } from '@renderer/stores/settings'
import { settingModel, useSettingsFields } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const customThemesStore = useCustomThemesStore()
const toast = useToast()

const showSection = computed(() => vis('theme.customCssEnabled') || vis('theme.customCss'))

const customCssEnabled = settingModel('theme.customCssEnabled', {
  errorTitle: "Couldn't update Custom CSS toggle"
})

const storedCss = settingModel('theme.customCss', {
  debounceMs: 300,
  errorTitle: "Couldn't save custom CSS"
})

const draftCss = ref(storedCss.value)
const cssError = ref<string | null>(null)

watch(
  () => settingsStore.get('theme.customCss'),
  (incoming) => {
    if (incoming !== draftCss.value) {
      draftCss.value = incoming
      cssError.value = null
    }
  }
)

const hasCss = computed(() => draftCss.value.length > 0)
const cssBytes = computed(() => utf8ByteLength(draftCss.value))

const sizeLabel = computed(() => {
  const bytes = cssBytes.value
  const formatted = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
  return `${formatted} / 128 KB`
})

const sizeBadgeColor = computed<'error' | 'warning' | 'neutral'>(() => {
  if (cssBytes.value > MAX_THEME_CSS_BYTES) return 'error'
  if (cssBytes.value > MAX_THEME_CSS_BYTES * 0.85) return 'warning'
  return 'neutral'
})

const cssDescription = computed(() => {
  if (customThemesStore.activeTheme) {
    return `Applied after base tokens and Polish. Synced with “${customThemesStore.activeTheme.name}” when saved or edited in CodeMirror.`
  }
  return desc('theme.customCss')
})

function onDraftUpdate(value: string | number): void {
  const next = String(value)
  draftCss.value = next
  const validated = validateThemeCss(next)
  if (!validated.ok) {
    cssError.value = validated.error
    return
  }
  cssError.value = null
  storedCss.value = validated.css
}

function onOpenInEditor(): void {
  void customThemesStore.openCssInEditor()
}

async function onResetCss(): Promise<void> {
  const previous = draftCss.value
  if (!previous) return
  draftCss.value = ''
  cssError.value = null
  try {
    const cleared = await settingsStore.set('theme.customCss', '', {
      errorTitle: "Couldn't clear Custom CSS"
    })
    if (!cleared) {
      draftCss.value = previous
      return
    }
    toast.add({
      title: 'Custom CSS cleared',
      icon: 'i-tabler-rotate',
      color: 'neutral',
      actions: [
        {
          label: 'Undo',
          color: 'neutral',
          variant: 'soft',
          onClick: () => {
            draftCss.value = previous
            void settingsStore.set('theme.customCss', previous).catch((error) => {
              notifyError({ title: "Couldn't restore Custom CSS", error })
            })
          }
        }
      ]
    })
  } catch (error) {
    draftCss.value = previous
    notifyError({ title: "Couldn't clear Custom CSS", error })
  }
}
</script>
