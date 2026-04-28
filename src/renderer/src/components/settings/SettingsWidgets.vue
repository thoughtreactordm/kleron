<template>
  <SettingsSection
    label="Widgets"
    description="Toggle widgets shown in the bottom bar."
  >
    <div class="space-y-6">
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
            <h4 class="text-xs font-semibold uppercase tracking-wide text-muted">Built-in</h4>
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
                <p class="text-sm font-medium truncate">{{ widget.manifest.name }}</p>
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
            <h4 class="text-xs font-semibold uppercase tracking-wide text-primary">Custom</h4>
            <span class="ml-auto text-[10px] text-muted">~/.allurbase/widgets/</span>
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
                <p class="text-sm font-medium truncate">{{ widget.manifest.name }}</p>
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
          <code class="font-mono text-[11px] bg-elevated px-1 py-0.5 rounded">
            ~/.allurbase/widgets/
          </code>
          to add them.
        </div>
      </template>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWidgetStore } from '@renderer/stores/widgets'
import SettingsSection from './SettingsSection.vue'

const widgetStore = useWidgetStore()

const builtinWidgets = computed(() => widgetStore.allWidgets.filter((w) => w.source === 'builtin'))
const externalWidgets = computed(() =>
  widgetStore.allWidgets.filter((w) => w.source === 'external')
)

function openExternalUrl(url: string): void {
  window.api.widgetsOpenExternal(url)
}
</script>
