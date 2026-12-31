<template>
  <div
    v-if="chips.length"
    class="flex items-center gap-0.5"
  >
    <UPopover
      v-for="chip in chips"
      :key="chip.brand"
      :ui="{ content: 'w-112 max-w-[calc(100vw-2rem)]' }"
    >
      <UTooltip :text="chip.title">
        <UButton
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="chip.ariaLabel"
          :ui="{ base: 'h-5 gap-1 px-1.5 py-0 text-xs text-muted' }"
        >
          <UIcon
            :name="chip.icon"
            class="size-3.5 shrink-0"
          />
          <template
            v-for="item in chip.headline"
            :key="item.id"
          >
            <!-- The trailing space keeps "30d 0%" two words in the text
                 (the flex gap is only visual), matching the aria-label. -->
            <span
              v-if="item.tag"
              class="text-dimmed"
              >{{ `${item.tag} ` }}</span
            >
            <span
              class="tabular-nums"
              :class="item.textClass"
              >{{ item.value }}</span
            >
          </template>
        </UButton>
      </UTooltip>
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
</template>

<script setup lang="ts">
// Plan usage on the bottom bar: session and weekly percent for plans, the monthly allotment for
// Kiro, and the credit balance or key limit for API-key services. Shares chip derivation and
// ref-counted background polling with the Hub left strip via `usePlanUsageChips`.
import { useSettingsStore } from '@renderer/stores/settings'
import { usePlanUsageChips } from '@renderer/composables/usePlanUsageChips'
import ProviderUsageDetails from '@renderer/components/chat/ProviderUsageDetails.vue'

const settingsStore = useSettingsStore()
const { chips, now } = usePlanUsageChips({
  enabled: () => settingsStore.get('chat.hud.bottomBarUsage') as boolean
})
</script>
