<template>
  <KleronCardWidget
    v-if="spec.kind === 'card'"
    :spec="spec"
  />
  <KleronCardListWidget
    v-else-if="spec.kind === 'card-list'"
    :spec="spec"
  />
  <KleronDocWidget
    v-else-if="spec.kind === 'doc'"
    :spec="spec"
  />
  <KleronDocHitsWidget
    v-else-if="spec.kind === 'doc-hits'"
    :spec="spec"
  />
  <KleronWorkstreamsWidget
    v-else-if="spec.kind === 'workstreams'"
    :spec="spec"
  />
  <KleronConsoleWidget
    v-else-if="spec.kind === 'console'"
    :spec="spec"
  />
  <KleronNetworkWidget
    v-else-if="spec.kind === 'network'"
    :spec="spec"
  />
  <KleronChatHitsWidget
    v-else-if="spec.kind === 'chat-hits'"
    :spec="spec"
  />
  <KleronWorkspaceWidget
    v-else-if="spec.kind === 'workspace'"
    :spec="spec"
  />
  <KleronSettingsWidget
    v-else-if="spec.kind === 'settings'"
    :spec="spec"
  />
  <KleronFamiliarRequestWidget
    v-else-if="spec.kind === 'familiar-request'"
    :spec="spec"
  />
  <KleronDispatchWidget
    v-else-if="spec.kind === 'dispatch'"
    :spec="spec"
  />
  <KleronHandoffWidget
    v-else-if="spec.kind === 'handoff'"
    :spec="spec"
  />
  <KleronHandbackWidget
    v-else-if="spec.kind === 'handback'"
    :spec="spec"
  />
  <SquadRouteCard
    v-else-if="spec.kind === 'squad-route'"
    :text="spec.text"
    :outcome="spec.outcome"
  />
  <!-- A progress note only needs its full text; the header has its opening. -->
  <p
    v-else-if="spec.kind === 'progress'"
    class="type-supporting px-1 whitespace-pre-wrap text-default"
  >
    {{ spec.message }}
  </p>
</template>

<script setup lang="ts">
/**
 * Rich result for a Kleron tool call, dispatched on the spec from
 * `resolveKleronWidget`. Each widget family adds one branch here.
 */
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import KleronCardWidget from './KleronCardWidget.vue'
import KleronCardListWidget from './KleronCardListWidget.vue'
import KleronDocWidget from './KleronDocWidget.vue'
import KleronDocHitsWidget from './KleronDocHitsWidget.vue'
import KleronWorkstreamsWidget from './KleronWorkstreamsWidget.vue'
import KleronConsoleWidget from './KleronConsoleWidget.vue'
import KleronNetworkWidget from './KleronNetworkWidget.vue'
import KleronChatHitsWidget from './KleronChatHitsWidget.vue'
import KleronWorkspaceWidget from './KleronWorkspaceWidget.vue'
import KleronSettingsWidget from './KleronSettingsWidget.vue'
import KleronFamiliarRequestWidget from './KleronFamiliarRequestWidget.vue'
import KleronDispatchWidget from './KleronDispatchWidget.vue'
import KleronHandoffWidget from './KleronHandoffWidget.vue'
import KleronHandbackWidget from './KleronHandbackWidget.vue'
import SquadRouteCard from '../squad/SquadRouteCard.vue'

defineProps<{
  spec: WidgetSpec
}>()
</script>
