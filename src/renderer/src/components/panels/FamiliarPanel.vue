<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden">
      <div class="shrink-0 flex items-center gap-2 border-b border-default px-3 py-1.5">
        <UTabs
          v-model="tab"
          :items="tabs"
          :content="false"
          variant="pill"
          size="xs"
        />
        <span class="flex-1" />
        <UTooltip
          v-if="familiar.running && familiar.status"
          :text="familiar.status.role"
        >
          <span class="type-supporting text-muted truncate">
            {{ familiar.name }}
            <template v-if="familiar.status.activeRuns">
              · {{ familiar.status.activeRuns }} running
            </template>
          </span>
        </UTooltip>
      </div>

      <PanelEmpty
        v-if="!familiar.running"
        :icon="familiar.status?.error ? 'i-lucide-circle-alert' : 'i-lucide-cat'"
        :title="
          familiar.status?.error ? `${familiar.name} couldn't start` : `${familiar.name} is off`
        "
        :description="
          familiar.status?.error
            ? `${familiar.status.error}. Turn it off and on again in Settings to retry.`
            : 'Turn it on in Settings to see its inbox, runs and mandates.'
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

      <FamiliarTellBar
        v-if="familiar.running && familiar.tab === 'inbox'"
        class="shrink-0 px-3 pt-3"
      />
      <div
        v-if="familiar.running"
        class="flex-1 min-h-0 overflow-y-auto"
      >
        <FamiliarInbox v-if="familiar.tab === 'inbox'" />
        <FamiliarBrief v-else-if="familiar.tab === 'brief'" />
        <FamiliarRuns v-else-if="familiar.tab === 'runs'" />
        <FamiliarMandates v-else-if="familiar.tab === 'mandates'" />
        <FamiliarPolicy v-else />
      </div>

      <FamiliarMandateForm />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
/**
 * FamiliarPanel (spec-familiar §5.10): approve requests, read the brief, watch
 * runs, manage mandates and read the policy. Tell Familiar… sits on top of the Inbox. It only shows main's state and sends
 * decisions (§5.1); the store follows `familiar:changed` for it.
 */
import { computed } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import { useFamiliarStore, type FamiliarTab } from '@renderer/stores/familiar'
import { openSettingsAt } from '@renderer/composables/usePanelCommands'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import FamiliarInbox from './familiar/FamiliarInbox.vue'
import FamiliarBrief from './familiar/FamiliarBrief.vue'
import FamiliarRuns from './familiar/FamiliarRuns.vue'
import FamiliarMandates from './familiar/FamiliarMandates.vue'
import FamiliarPolicy from './familiar/FamiliarPolicy.vue'
import FamiliarMandateForm from './familiar/FamiliarMandateForm.vue'
import FamiliarTellBar from './familiar/FamiliarTellBar.vue'

const familiar = useFamiliarStore()

const tab = computed({
  get: () => familiar.tab,
  set: (value: string | number) => {
    familiar.tab = value as FamiliarTab
  }
})

const tabs = computed<TabsItem[]>(() => [
  {
    label: 'Inbox',
    value: 'inbox',
    icon: 'i-lucide-inbox',
    ...(familiar.unreadActionCount && {
      badge: { label: String(familiar.unreadActionCount), size: 'sm' }
    })
  },
  { label: 'Brief', value: 'brief', icon: 'i-lucide-newspaper' },
  { label: 'Runs', value: 'runs', icon: 'i-lucide-activity' },
  { label: 'Mandates', value: 'mandates', icon: 'i-lucide-scroll-text' },
  { label: 'Policy', value: 'policy', icon: 'i-lucide-shield' }
])
</script>
