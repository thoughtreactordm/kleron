<template>
  <SettingsSection section="widgets">
    <div class="space-y-6">
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs text-muted">
          Custom widgets load from
          <code class="font-mono type-micro bg-elevated px-1 py-0.5 rounded">
            ~/.kleron/widgets/
          </code>
        </p>
        <UButton
          icon="i-lucide-refresh-cw"
          size="xs"
          variant="soft"
          color="neutral"
          :loading="reloading"
          label="Reload"
          @click="reloadWidgets"
        />
      </div>

      <div
        v-if="widgetStore.allWidgets.length === 0"
        class="rounded-lg border border-default p-6 text-sm text-muted text-center"
      >
        <UIcon
          name="i-lucide-blocks"
          class="size-6 mx-auto mb-2"
        />
        No widgets registered yet.
      </div>
      <template v-else>
        <!-- Built-in Widgets -->
        <div
          v-if="builtinWidgets.length > 0"
          class="space-y-3"
        >
          <div class="flex items-center gap-2 pb-1 border-b border-default">
            <UIcon
              name="i-lucide-box"
              class="size-4 text-muted"
            />
            <h4 class="type-section-label text-muted">Built-in</h4>
          </div>
          <div
            v-for="widget in builtinWidgets"
            :key="widget.manifest.id"
            class="flex items-center justify-between rounded-lg border border-default px-4 py-3"
          >
            <div class="flex items-center gap-3 min-w-0">
              <UIcon
                :name="widget.manifest.icon"
                class="size-5 shrink-0 text-muted"
              />
              <div class="min-w-0">
                <p class="type-item-title truncate">{{ widget.manifest.name }}</p>
                <p class="text-xs text-muted truncate">
                  by {{ widget.manifest.author }} ·
                  {{ widget.manifest.type === 'thin' ? 'Status' : 'Interactive' }}
                </p>
              </div>
            </div>
            <USwitch
              :model-value="widgetStore.isWidgetEnabled(widget.manifest.id)"
              @update:model-value="widgetStore.toggleWidget(widget.manifest.id, $event)"
            />
          </div>
        </div>

        <!-- Custom / External Widgets -->
        <div
          v-if="externalWidgets.length > 0"
          class="space-y-3"
        >
          <div class="flex items-center gap-2 pb-1 border-b border-primary/30">
            <UIcon
              name="i-lucide-puzzle"
              class="size-4 text-primary"
            />
            <h4 class="type-section-label text-primary">Custom</h4>
          </div>
          <div
            v-for="widget in externalWidgets"
            :key="widget.manifest.id"
            class="flex items-center justify-between rounded-lg border border-primary/20 px-4 py-3"
          >
            <div class="flex items-center gap-3 min-w-0">
              <UIcon
                :name="widget.manifest.icon"
                class="size-5 shrink-0 text-primary"
              />
              <div class="min-w-0">
                <p class="type-item-title truncate">{{ widget.manifest.name }}</p>
                <p class="text-xs text-muted truncate">
                  by {{ widget.manifest.author }} ·
                  {{ widget.manifest.type === 'thin' ? 'Status' : 'Interactive' }}
                  <a
                    v-if="widget.manifest.url"
                    :href="widget.manifest.url"
                    class="text-primary hover:underline ml-1"
                    @click.prevent="openExternalUrl(widget.manifest.url!)"
                  >
                    ↗ Source
                  </a>
                </p>
                <p
                  v-if="widget.status === 'error'"
                  class="text-xs text-error line-clamp-2"
                  :title="widget.error"
                >
                  Failed to load: {{ widget.error }}
                </p>
              </div>
            </div>
            <USwitch
              :model-value="widgetStore.isWidgetEnabled(widget.manifest.id)"
              @update:model-value="widgetStore.toggleWidget(widget.manifest.id, $event)"
            />
          </div>
        </div>

        <div
          v-if="externalWidgets.length === 0"
          class="rounded-lg border border-dashed border-default p-4 text-xs text-muted text-center"
        >
          <UIcon
            name="i-lucide-puzzle"
            class="size-4 mx-auto mb-1"
          />
          No custom widgets installed. Drop widget folders into
          <code class="font-mono type-micro bg-elevated px-1 py-0.5 rounded">
            ~/.kleron/widgets/
          </code>
          to add them.
        </div>
      </template>

      <!-- Skipped Widgets -->
      <div
        v-if="widgetStore.skipped.length > 0"
        class="space-y-3"
      >
        <div class="flex items-center gap-2 pb-1 border-b border-warning/30">
          <UIcon
            name="i-lucide-alert-triangle"
            class="size-4 text-warning"
          />
          <h4 class="type-section-label text-warning">Skipped</h4>
        </div>
        <div
          v-for="entry in widgetStore.skipped"
          :key="entry.id"
          class="flex items-center justify-between rounded-lg border border-warning/20 px-4 py-3"
        >
          <div class="min-w-0">
            <p class="type-item-title truncate">{{ entry.name }}</p>
            <p class="text-xs text-muted truncate">{{ entry.id }} · {{ entry.reason }}</p>
          </div>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useWidgetStore } from '@renderer/stores/widgets'
import { notifyError } from '@renderer/utils/notifyError'
import { isAllowedExternalUrl } from '@shared/widgetPolicy'
import SettingsSection from './SettingsSection.vue'

// The whole section renders on a search match, so the filter is accepted but unused.
defineProps<{
  filter?: Set<string> | null
}>()

const widgetStore = useWidgetStore()

const builtinWidgets = computed(() => widgetStore.allWidgets.filter((w) => w.source === 'builtin'))
const externalWidgets = computed(() =>
  widgetStore.allWidgets.filter((w) => w.source === 'external')
)

const reloading = ref(false)

async function reloadWidgets(): Promise<void> {
  reloading.value = true
  try {
    await widgetStore.reloadExternalWidgets()
  } finally {
    reloading.value = false
  }
}

function openExternalUrl(url: string): void {
  const title = 'Could not open the widget source link'
  if (!isAllowedExternalUrl(url)) {
    notifyError({
      title,
      description: `"${url}" is not an http(s) link. Fix "url" in the widget's manifest.json.`
    })
    return
  }
  window.api.widgetsOpenExternal(url).catch((error) => notifyError({ title, error }))
}
</script>
