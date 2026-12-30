<template>
  <!-- Elevated provider usage readout in the footer of the expanded Hub left strip.
       Reuses `usePlanUsageChips` (shared thresholds & ref-counted polling) and
       `ProviderUsageDetails` popovers. Inside a Space, usage stays in BottomBar.vue. -->
  <section
    v-if="chips.length"
    aria-label="Agent usage"
    data-hub-usage-strip
    class="flex flex-col gap-1"
  >
    <div
      class="fx-divider-h mb-1 border-t border-default"
      aria-hidden="true"
    />
    <p class="type-section-label text-muted">Usage</p>
    <div class="flex flex-col gap-0.5">
      <UPopover
        v-for="chip in chips"
        :key="chip.brand"
        :content="{ side: 'right', align: 'end', sideOffset: 8 }"
        :ui="{ content: 'w-96 max-w-[calc(100vw-2rem)]' }"
      >
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          block
          :aria-label="chip.ariaLabel"
          :data-usage-strip-row="chip.brand"
          class="justify-between gap-2 px-2 py-1 font-normal text-toned"
        >
          <span class="flex min-w-0 items-center gap-1.5">
            <UIcon
              :name="chip.icon"
              class="size-3.5 shrink-0 text-muted"
            />
            <span class="truncate text-xs text-default">{{ chip.label }}</span>
          </span>
          <span class="flex shrink-0 items-center gap-1.5 text-xs tabular-nums">
            <span
              v-for="item in chip.headline"
              :key="item.id"
              class="inline-flex items-baseline gap-0.5"
            >
              <span
                v-if="item.tag"
                class="text-dimmed"
                >{{ `${item.tag} ` }}</span
              >
              <span :class="item.stripTextClass">{{ item.value }}</span>
            </span>
          </span>
        </UButton>
        <template #content>
          <ProviderUsageDetails
            :brand="chip.brand"
            :provider="chip.provider"
            :windows="chip.windows"
            :now="now"
          />
        </template>
      </UPopover>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useSettingsStore } from '@renderer/stores/settings'
import { usePlanUsageChips } from '@renderer/composables/usePlanUsageChips'
import ProviderUsageDetails from '@renderer/components/chat/ProviderUsageDetails.vue'

const settingsStore = useSettingsStore()
const { chips, now } = usePlanUsageChips({
  enabled: () => settingsStore.get('hub.showUsageInStrip') as boolean
})
</script>
