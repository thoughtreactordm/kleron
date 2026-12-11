<template>
  <UModal
    v-if="orphanMounted"
    :open="orphanOpen"
    title="Re-run this card?"
    @update:open="actions.dismissOrphan"
  >
    <template #body>
      <p class="text-sm text-default">
        <strong>{{ orphanTitle }}</strong> is already bound to a worktree. Re-running starts fresh
        work in a new worktree and <strong>orphans</strong> the existing one (its branch is kept —
        merge or delete it from the Agents panel). Continue?
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="actions.dismissOrphan(false)"
        />
        <UButton
          color="warning"
          label="Re-run anyway"
          :loading="kicking"
          @click="actions.confirmOrphan"
        />
      </div>
    </template>
  </UModal>

  <WorktreeDiscardDialog
    v-if="discardMounted"
    :open="discardOpen"
    :branch-name="discardBranch"
    @confirm="actions.confirmDiscard"
    @cancel="actions.cancelDiscard"
    @update:open="actions.setDiscardOpen"
  />

  <CommandPickerModal
    v-if="pickerMounted"
    :open="pickerOpen"
    :title="pickerTitle"
    :description="pickerDescription"
    :placeholder="pickerPlaceholder"
    :groups="pickerGroups"
    :empty-text="pickerEmptyText"
    @update:open="(v) => !v && actions.closeCardPicker()"
    @select="onPickerSelect"
  >
    <template #item-leading="{ item }">
      <span
        v-if="item.wsColor"
        class="size-2.5 shrink-0 rounded-full ring-1 ring-inset ring-default"
        :style="workstreamDotStyle(String(item.wsColor))"
      />
      <UIcon
        v-else-if="item.icon"
        :name="String(item.icon)"
        class="size-4 shrink-0"
      />
    </template>
    <template #item-trailing="{ item }">
      <UIcon
        v-if="item.selected"
        name="i-lucide-check"
        class="size-3.5 text-primary shrink-0"
      />
    </template>
  </CommandPickerModal>
</template>

<script setup lang="ts">
import { computed, ref, unref, watch, type Ref } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import WorktreeDiscardDialog from '@renderer/components/WorktreeDiscardDialog.vue'
import CommandPickerModal from '@renderer/components/shared/CommandPickerModal.vue'
import type { KanbanCardMenu } from '@renderer/composables/useKanbanCardMenu'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { agentBrandLabel } from '@shared/agentBrands'
import { workstreamDotStyle } from '@renderer/utils/workstreamColor'
import type { AgentConfig, EffortLevel } from '@renderer/types'

interface CardPickerItem extends CommandPaletteItem {
  wsColor?: string
  selected?: boolean
  action?: () => void
}

const props = defineProps<{ actions: KanbanCardMenu }>()

const kanban = useKanbanStore()
const { agents, isAgentAvailable } = useAgentConfig()

const orphanOpen = computed(() => unref(props.actions.orphanOpen))
const orphanTitle = computed(() => unref(props.actions.orphanTitle))
const kicking = computed(() => unref(props.actions.kicking))
const discardOpen = computed(() => unref(props.actions.discardDialogOpen))
const discardBranch = computed(() => unref(props.actions.discardTarget)?.branch ?? '')

const pickerState = computed(() => unref(props.actions.pickerState))
const pickerOpen = computed(() => pickerState.value !== null)

const pickerTitle = computed(() => {
  const mode = pickerState.value?.mode
  if (mode === 'workstream') return 'Set workstream'
  if (mode === 'kickoff') return 'Kick off with…'
  return 'Set agent'
})

const pickerDescription = computed(() => pickerState.value?.card.title ?? '')

const pickerPlaceholder = computed(() => {
  const mode = pickerState.value?.mode
  if (mode === 'workstream') return 'Search workstreams by tag or name…'
  if (mode === 'kickoff') return 'Search agents to kick off…'
  return 'Search agents…'
})

const pickerEmptyText = computed(() =>
  pickerState.value?.mode === 'workstream' ? 'No matching workstreams' : 'No matching agents'
)

const cardCountsByWorkstream = computed(() => {
  const counts = new Map<string, number>()
  for (const c of kanban.allCards) {
    if (c.workstream) counts.set(c.workstream, (counts.get(c.workstream) ?? 0) + 1)
  }
  return counts
})

const pickerGroups = computed<CommandPaletteGroup<CardPickerItem>[]>(() => {
  const state = pickerState.value
  if (!state) return []
  const { mode, card } = state

  if (mode === 'workstream') {
    const groups: CommandPaletteGroup<CardPickerItem>[] = []
    if (card.workstream) {
      groups.push({
        id: 'clear',
        items: [
          {
            label: 'Clear workstream',
            description: 'Remove workstream assignment from this card',
            icon: 'i-lucide-x',
            action: () => props.actions.setCardWorkstream(card, '')
          }
        ]
      })
    }
    const items: CardPickerItem[] = kanban.workstreams.map((ws) => {
      const count = cardCountsByWorkstream.value.get(ws.tag) ?? 0
      const meta: string[] = [`${count} ${count === 1 ? 'card' : 'cards'}`]
      if (ws.integrationBranch) meta.push(ws.integrationBranch)
      if (ws.description) meta.push(ws.description)
      return {
        label: `${ws.tag} · ${ws.name}`,
        description: meta.join(' · '),
        wsColor: ws.color,
        selected: card.workstream === ws.tag,
        action: () => props.actions.setCardWorkstream(card, ws.tag)
      }
    })
    groups.push({ id: 'workstreams', label: 'Workstreams', items })
    return groups
  }

  // Group agents by brand for both 'agent' and 'kickoff' modes.
  const byBrand = new Map<string, AgentConfig[]>()
  for (const agent of agents.value) {
    const key = agent.brand ?? 'other'
    const list = byBrand.get(key) ?? []
    list.push(agent)
    byBrand.set(key, list)
  }

  const groups: CommandPaletteGroup<CardPickerItem>[] = []
  if (mode === 'agent' && card.agent) {
    groups.push({
      id: 'clear',
      items: [
        {
          label: 'Clear agent',
          description: 'Use the default kickoff agent',
          icon: 'i-lucide-x',
          action: () => props.actions.setCardAgent(card, '')
        }
      ]
    })
  }

  for (const [brand, list] of byBrand) {
    const items: CardPickerItem[] = list.map((agent) => {
      const available = isAgentAvailable(agent)
      const meta: string[] = agent.model ? [agent.model] : []
      if (agent.supportsEffort) meta.push('effort')
      if (!available) meta.push('not installed')

      if (mode === 'kickoff') {
        if (agent.supportsEffort && available) {
          const effortChildren: CardPickerItem[] = props.actions
            .effortOptionsFor(agent)
            .map((opt) => ({
              label: opt.label,
              description: `${agent.label} · ${agent.model}`,
              icon: 'i-lucide-brain',
              action: () => {
                void props.actions.kickoff(card, {
                  agent,
                  effort: opt.value as EffortLevel | null,
                  force: false
                })
              }
            }))
          return {
            label: agent.label,
            description: meta.join(' · '),
            icon: agent.icon,
            placeholder: `Choose effort for ${agent.label}…`,
            children: effortChildren
          }
        }
        return {
          label: agent.label,
          description: meta.join(' · '),
          icon: agent.icon,
          disabled: !available,
          action: () => {
            if (available) {
              void props.actions.kickoff(card, { agent, effort: null, force: false })
            }
          }
        }
      }

      return {
        label: agent.label,
        description: meta.join(' · '),
        icon: agent.icon,
        selected: card.agent === agent.id,
        action: () => props.actions.setCardAgent(card, agent.id)
      }
    })
    groups.push({ id: `brand-${brand}`, label: agentBrandLabel(brand), items })
  }
  return groups
})

function onPickerSelect(item: CommandPaletteItem): void {
  ;(item as CardPickerItem).action?.()
}

// Every kanban card owns a set of these, and a chat transcript can show dozens
// of cards (WS25-21). A closed UModal still mounts its dialog root, portal and
// teleport, so each one mounts the first time it opens and then stays, which
// keeps its close animation.
function mountedOnceOpen(open: Ref<boolean>): Ref<boolean> {
  const mounted = ref(open.value)
  watch(open, (isOpen) => {
    if (isOpen) mounted.value = true
  })
  return mounted
}
const orphanMounted = mountedOnceOpen(orphanOpen)
const discardMounted = mountedOnceOpen(discardOpen)
const pickerMounted = mountedOnceOpen(pickerOpen)
</script>
