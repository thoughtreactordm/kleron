<template>
  <div
    class="overflow-hidden rounded-lg border border-default bg-canvas"
    data-theme-preview-strip
  >
    <div
      class="flex flex-wrap items-center justify-between gap-2 bg-elevated/40 px-3 py-1.5"
      :class="expanded ? 'border-b border-default' : ''"
    >
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-tabler-eye"
        :trailing-icon="expanded ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
        :aria-expanded="expanded"
        class="min-w-0"
        data-preview-toggle
        @click="expanded = !expanded"
      >
        <span class="text-xs font-semibold text-highlighted">Live preview</span>
        <span class="truncate type-micro text-dimmed">
          {{ themeLabel }} · {{ currentTheme.mode }}
        </span>
      </UButton>

      <div class="flex shrink-0 items-center gap-1">
        <UButton
          v-for="pill in polishPills"
          :key="pill.id"
          :icon="pill.icon"
          :label="pill.label"
          :color="pill.model.value ? 'primary' : 'neutral'"
          :variant="pill.model.value ? 'soft' : 'ghost'"
          size="xs"
          :aria-pressed="pill.model.value"
          :data-polish-pill="pill.id"
          @click="pill.model.value = !pill.model.value"
        />
      </div>
    </div>

    <UCollapsible v-model:open="expanded">
      <template #content>
        <div class="grid grid-cols-1 gap-2.5 p-2.5 sm:grid-cols-2">
          <!-- Left pane: compact controls + mini chat turn -->
          <div
            class="fx-panel flex flex-col justify-between gap-2 rounded-md border border-accented bg-default p-2.5"
            data-preview-tile="controls"
          >
            <div class="space-y-2">
              <div class="flex flex-wrap items-center gap-1.5">
                <UButton
                  color="primary"
                  variant="solid"
                  size="xs"
                  label="Primary"
                />
                <UButton
                  color="neutral"
                  variant="subtle"
                  size="xs"
                  label="Subtle"
                />
                <UBadge
                  label="Primary"
                  color="primary"
                  variant="subtle"
                  size="sm"
                />
                <UBadge
                  label="Success"
                  color="success"
                  variant="subtle"
                  size="sm"
                />
              </div>

              <UInput
                v-model="sampleInput"
                size="xs"
                icon="i-tabler-search"
                placeholder="Focus to test ring…"
                aria-label="Preview search input"
                class="w-full"
              />
            </div>

            <div class="space-y-1.5">
              <div class="ms-4 rounded-md bg-elevated px-2 py-1 type-micro text-highlighted">
                Refine borders and contrast.
              </div>
              <div
                class="chat-card fx-card space-y-0.5 rounded-md border border-default bg-elevated/60 px-2.5 py-1.5"
              >
                <div class="flex items-center gap-1.5">
                  <UIcon
                    name="i-tabler-sparkles"
                    class="size-3.5 shrink-0 text-primary"
                  />
                  <span class="type-micro font-medium text-highlighted">Assistant</span>
                </div>
                <p class="type-micro text-muted">
                  Edits repaint surfaces, rims, and chat cards live.
                </p>
              </div>
            </div>
          </div>

          <!-- Right pane: 4-line syntax snippet + Glass overlay + border pair -->
          <div
            class="fx-panel flex flex-col justify-between gap-2 rounded-md border border-default bg-default p-2.5"
            data-preview-tile="code"
          >
            <pre
              class="chat-card-pre overflow-x-auto rounded-md border border-default bg-muted/60 px-2.5 py-2 font-mono type-micro leading-relaxed"
              data-preview-syntax
            ><code class="block"><span :style="{ color: syntaxColors.comment }">// Live theme preview</span>
<span :style="{ color: syntaxColors.keyword }">const</span> <span :style="{ color: syntaxColors.variable }">radius</span><span :style="{ color: syntaxColors.punctuation }">:</span> <span :style="{ color: syntaxColors.type }">number</span> <span :style="{ color: syntaxColors.operator }">=</span> <span :style="{ color: syntaxColors.number }">8</span>
<span :style="{ color: syntaxColors.keyword }">export function</span> <span :style="{ color: syntaxColors.function }">apply</span><span :style="{ color: syntaxColors.punctuation }">(</span><span :style="{ color: syntaxColors.variable }">id</span><span :style="{ color: syntaxColors.punctuation }">:</span> <span :style="{ color: syntaxColors.type }">string</span><span :style="{ color: syntaxColors.punctuation }">) {</span>
  <span :style="{ color: syntaxColors.keyword }">return</span> <span :style="{ color: syntaxColors.function }">format</span><span :style="{ color: syntaxColors.punctuation }">(</span><span :style="{ color: syntaxColors.variable }">id</span><span :style="{ color: syntaxColors.punctuation }">,</span> <span :style="{ color: syntaxColors.variable }">radius</span><span :style="{ color: syntaxColors.punctuation }">) }</span></code></pre>

            <div class="flex items-center gap-1.5">
              <div
                class="relative min-w-0 flex-1 overflow-hidden rounded border border-default bg-primary/20 p-1"
              >
                <span
                  class="pointer-events-none absolute -end-2 -top-2 size-8 rounded-full bg-secondary/40"
                  aria-hidden="true"
                />
                <div
                  class="fx-overlay relative truncate rounded border border-default bg-elevated/80 px-2 py-0.5 type-micro text-default"
                >
                  Glass overlay
                </div>
              </div>
              <div
                class="shrink-0 rounded border border-primary/60 bg-elevated px-2 py-1 type-micro text-highlighted"
              >
                Active
              </div>
              <div
                class="shrink-0 rounded border border-default bg-default px-2 py-1 type-micro text-muted"
              >
                Inactive
              </div>
            </div>
          </div>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { findTheme } from '@shared/theme'
import { resolveRoleColors } from '@renderer/codemirror/theme/roles'
import { resolveVariant } from '@renderer/codemirror/theme/selection'
import { settingModel } from '@renderer/composables/useSettingsFields'
import { currentTheme } from '@renderer/composables/useThemeSync'
import { useSettingsStore } from '@renderer/stores/settings'
import { POLISH_KEYS } from '@renderer/theme/polish'

const settingsStore = useSettingsStore()

const expanded = ref(true)
const sampleInput = ref('Search tokens')

const polishDepth = settingModel(POLISH_KEYS.depth)
const polishSheen = settingModel(POLISH_KEYS.sheen)
const polishGlass = settingModel(POLISH_KEYS.glass)

const polishPills = computed(() => [
  { id: 'depth', label: 'Depth', icon: 'i-tabler-stack-2', model: polishDepth },
  { id: 'sheen', label: 'Sheen', icon: 'i-tabler-sparkles', model: polishSheen },
  { id: 'glass', label: 'Glass', icon: 'i-tabler-layout-navbar', model: polishGlass }
])

const themeLabel = computed(
  () => findTheme(currentTheme.value.themeId)?.label ?? currentTheme.value.themeId
)

const syntaxColors = computed(() =>
  resolveRoleColors(
    settingsStore.get('editor.syntaxPalette'),
    resolveVariant(currentTheme.value.mode, settingsStore.get('theme.darkSurface'))
  )
)
</script>
