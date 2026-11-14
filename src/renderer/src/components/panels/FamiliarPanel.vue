<template>
  <DockviewProviders>
    <div class="h-full flex flex-col overflow-hidden">
      <PanelHeader>
        <UTabs
          v-model="tab"
          :items="tabs"
          :content="false"
          variant="pill"
          size="xs"
        />
        <!-- Familiar's face: what it's doing right now. Drop a pin on it to hand it over. -->
        <UTooltip
          v-if="familiar.running && familiar.status"
          :text="drop.isOver.value ? `Hand to ${familiar.name}…` : familiar.status.role"
        >
          <span
            class="flex min-w-0 items-center gap-1.5 rounded-full pe-1.5 transition-shadow"
            :class="drop.isOver.value && 'ring-2 ring-primary/50 bg-primary/10'"
            @dragenter="drop.onDragenter"
            @dragover="drop.onDragover"
            @dragleave="drop.onDragleave"
            @drop="drop.onDrop"
          >
            <FamiliarAvatar
              :expression="expression"
              :size="22"
            />
            <span class="truncate text-sm font-semibold text-highlighted">{{ familiar.name }}</span>
            <span
              v-if="familiar.status.activeRuns"
              class="type-supporting shrink-0 text-muted"
              >{{ familiar.status.activeRuns }} running</span
            >
          </span>
        </UTooltip>
      </PanelHeader>

      <PanelEmpty
        v-if="!familiar.running"
        :icon="familiar.status?.error ? 'i-lucide-circle-alert' : 'i-lucide-cat'"
        :title="
          familiar.status?.error ? `${familiar.name} couldn't start` : `${familiar.name} is off`
        "
        :description="
          familiar.status?.error
            ? `${familiar.status.error}. Turn it off and on again in Settings to retry.`
            : 'Turn it on in Settings to see its inbox, runs and directives.'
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

      <!-- The Inbox scrolls its own thread, with Tell Familiar… under it -->
      <FamiliarInbox
        v-if="familiar.running && familiar.tab === 'inbox'"
        class="flex-1 min-h-0"
      />
      <div
        v-else-if="familiar.running"
        class="flex-1 min-h-0 overflow-y-auto"
      >
        <FamiliarBrief v-if="familiar.tab === 'brief'" />
        <FamiliarRuns v-else-if="familiar.tab === 'runs'" />
        <FamiliarDirectives v-else-if="familiar.tab === 'directives'" />
        <FamiliarPolicy v-else />
      </div>

      <FamiliarAccessForm />
      <FamiliarDirectiveForm />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
/**
 * FamiliarPanel (spec-familiar §5.10): approve requests, read the brief, watch
 * runs, manage directives and project access, and read the policy. Tell Familiar… sits under the
 * Inbox's thread. It only shows main's state and sends decisions (§5.1); the
 * store follows `familiar:changed` for it.
 */
import { computed, provide } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import { useFamiliarStore, type FamiliarTab } from '@renderer/stores/familiar'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import PanelHeader from './_shared/PanelHeader.vue'
import FamiliarInbox from './familiar/FamiliarInbox.vue'
import FamiliarBrief from './familiar/FamiliarBrief.vue'
import FamiliarRuns from './familiar/FamiliarRuns.vue'
import FamiliarDirectives from './familiar/FamiliarDirectives.vue'
import FamiliarPolicy from './familiar/FamiliarPolicy.vue'
import FamiliarAccessForm from './familiar/FamiliarAccessForm.vue'
import FamiliarDirectiveForm from './familiar/FamiliarDirectiveForm.vue'
import FamiliarAvatar from './familiar/avatar/FamiliarAvatar.vue'
import { useFamiliarExpression } from './familiar/avatar/expression'
import { FAMILIAR_COMPACT } from './familiar/familiarFormat'

// The full panel keeps the full gutter, even opened from the Hub's compact column.
provide(FAMILIAR_COMPACT, false)

const familiar = useFamiliarStore()
const expression = useFamiliarExpression()
const drop = useHandToFamiliar().dropTarget()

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
  { label: 'Directives', value: 'directives', icon: 'i-lucide-scroll-text' },
  { label: 'Policy', value: 'policy', icon: 'i-lucide-shield' }
])
</script>
