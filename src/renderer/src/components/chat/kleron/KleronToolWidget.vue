<template>
  <component
    :is="SPEC_WIDGETS[spec.kind as SpecWidgetKind]"
    v-if="spec.kind in SPEC_WIDGETS"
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
 * `resolveKleronWidget`. Each widget family that renders from its spec adds
 * one entry to `SPEC_WIDGETS`; the map's type makes a missing entry a type error.
 */
import type { Component } from 'vue'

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
import KleronDispatchWidget from './KleronDispatchWidget.vue'
import KleronHandoffWidget from './KleronHandoffWidget.vue'
import KleronHandbackWidget from './KleronHandbackWidget.vue'
import SquadRouteCard from '../squad/SquadRouteCard.vue'

/** Kinds that render outside the map: they don't take the whole spec. */
type SpecWidgetKind = Exclude<WidgetSpec['kind'], 'squad-route' | 'progress'>

const SPEC_WIDGETS: Record<SpecWidgetKind, Component> = {
  card: KleronCardWidget,
  'card-list': KleronCardListWidget,
  doc: KleronDocWidget,
  'doc-hits': KleronDocHitsWidget,
  workstreams: KleronWorkstreamsWidget,
  console: KleronConsoleWidget,
  network: KleronNetworkWidget,
  'chat-hits': KleronChatHitsWidget,
  workspace: KleronWorkspaceWidget,
  settings: KleronSettingsWidget,
  dispatch: KleronDispatchWidget,
  handoff: KleronHandoffWidget,
  handback: KleronHandbackWidget
}

defineProps<{
  spec: WidgetSpec
}>()
</script>
