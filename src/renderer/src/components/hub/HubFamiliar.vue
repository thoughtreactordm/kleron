<template>
  <section
    class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
  >
    <!-- Familiar's face and what it's doing. Drop a pin on it to hand it over. -->
    <div
      class="flex items-center gap-2 px-3 pt-2.5 pb-1.5 transition-shadow"
      :class="drop.isOver.value && 'bg-primary/10 ring-2 ring-primary/50 ring-inset'"
      @dragenter="drop.onDragenter"
      @dragover="drop.onDragover"
      @dragleave="drop.onDragleave"
      @drop="drop.onDrop"
    >
      <FamiliarAvatar
        :expression="expression"
        :size="22"
      />
      <h2 class="truncate text-sm font-semibold text-highlighted">{{ familiar.name }}</h2>
      <span
        v-if="familiar.running && familiar.status?.activeRuns"
        class="type-supporting shrink-0 text-muted"
        >{{ familiar.status.activeRuns }} running</span
      >
      <span class="flex-1" />
      <UTooltip
        v-if="familiar.running"
        text="Runs, brief, directives and policy"
      >
        <UButton
          icon="i-lucide-panel-right-open"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="`Open ${familiar.name}'s full panel`"
          @click="expanded = true"
        />
      </UTooltip>
      <UTooltip text="Collapse">
        <UButton
          icon="i-lucide-chevrons-right"
          color="neutral"
          variant="ghost"
          size="xs"
          :aria-label="`Collapse ${familiar.name}'s column`"
          @click="emit('collapse')"
        />
      </UTooltip>
    </div>

    <FamiliarInbox
      v-if="familiar.running"
      class="min-h-0 flex-1"
    />
    <PanelEmpty
      v-else
      :icon="familiar.status?.error ? 'i-lucide-circle-alert' : 'i-lucide-cat'"
      :title="
        familiar.status?.error ? `${familiar.name} couldn't start` : `${familiar.name} is off`
      "
      :description="
        familiar.status?.error
          ? `${familiar.status.error}. Turn it off and on again in Settings to retry.`
          : 'Turn it on in Settings to see its inbox here.'
      "
    >
      <template #action>
        <UButton
          label="Open Settings"
          icon="i-lucide-settings"
          color="neutral"
          variant="outline"
          size="sm"
          @click="openSettingsAt({ section: 'familiar' })"
        />
      </template>
    </PanelEmpty>

    <!-- The rest of Familiar, on demand: it also hosts the access and directive
         forms. Shorter than the window and centred, so its header clears the
         title bar and the window controls drawn over it. -->
    <USlideover
      v-model:open="expanded"
      inset
      :ui="{ content: 'inset-y-[max(3.5rem,8vh)] max-w-2xl overflow-hidden' }"
    >
      <template #content>
        <FamiliarPanel />
      </template>
    </USlideover>
  </section>
</template>

<script setup lang="ts">
/**
 * Familiar in the Hub's right column (spec-hub H7): just the inbox thread with
 * Tell Familiar… under it, in the compact gutter. Runs, Brief, Directives and
 * Policy open the full panel in a slideover, and so does anything in the feed
 * that sends you to one of those tabs (a run chip, a directive link), so a
 * link never goes nowhere.
 */
import { provide, ref, watch } from 'vue'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import FamiliarPanel from '@renderer/components/panels/FamiliarPanel.vue'
import PanelEmpty from '@renderer/components/panels/_shared/PanelEmpty.vue'
import FamiliarInbox from '@renderer/components/panels/familiar/FamiliarInbox.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { useFamiliarExpression } from '@renderer/components/panels/familiar/avatar/expression'
import { FAMILIAR_COMPACT } from '@renderer/components/panels/familiar/familiarFormat'

provide(FAMILIAR_COMPACT, true)

const emit = defineEmits<{ collapse: [] }>()

const familiar = useFamiliarStore()
const expression = useFamiliarExpression()
const drop = useHandToFamiliar().dropTarget()
const expanded = ref(false)

// The column only shows the inbox, so a jump to another tab opens the full panel.
watch(
  () => familiar.tab,
  (tab) => {
    if (tab !== 'inbox') expanded.value = true
  }
)

// Back on the inbox when it closes, so the next jump to a tab is a change again.
watch(expanded, (open) => {
  if (!open) familiar.tab = 'inbox'
})
</script>
