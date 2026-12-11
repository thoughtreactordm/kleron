import { computed, onMounted, toValue, type MaybeRefOrGetter } from 'vue'
import type { KanbanColumn, KanbanPriority } from '@shared/kanban'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type { AgentConfig } from '@renderer/types'
import { agentBrandLabel } from '@shared/agentBrands'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useWorkspaceStore } from '@renderer/stores/workspace'
import { useAgentConfig, ensureLazyCatalogsLoaded } from '@renderer/composables/useAgentConfig'
import {
  kanbanPriorityColor,
  kanbanStatusMeta,
  resolveWorkspaceRepoLabel
} from '@renderer/utils/kanbanMeta'

/**
 * Select lists shared by the card read view and the card editor.
 *
 * reka-ui reserves `''` for the cleared state, so "no workstream", "default
 * agent", "default effort", and "no repo" use sentinels. Callers map those
 * back to `''` before writing the card.
 */
export const NO_WORKSTREAM = '__none__'
export const NO_AGENT = '__default__'
export const NO_EFFORT = '__default__'
export const NO_REPO = '__none__'

export interface StatusFieldItem {
  label: string
  value: string
}

export interface PriorityFieldItem {
  label: string
  value: KanbanPriority
  icon: string
  color: string
}

export interface WorkstreamFieldItem {
  label: string
  description?: string
  value: string
  color?: string
}

export interface CardDepFieldItem {
  label: string
  description?: string
  value: string
  wsId?: string
  wsColor?: string
}

export interface AgentFieldItem {
  label: string
  description?: string
  value?: string
  icon?: string
  disabled?: boolean
  type?: 'label'
}

export interface EffortFieldItem {
  label: string
  value: ReasoningEffort | typeof NO_EFFORT
}

export interface LabelFieldItem {
  label: string
  value: string
}

export interface RepoFieldItem {
  label: string
  description?: string
  value: string
  disabled?: boolean
}

const PRIORITY_META: Record<KanbanPriority, { label: string; icon: string; color: string }> = {
  none: { label: 'None', icon: 'i-lucide-minus', color: kanbanPriorityColor('none') },
  low: { label: 'Low', icon: 'i-lucide-chevrons-down', color: kanbanPriorityColor('low') },
  medium: { label: 'Medium', icon: 'i-lucide-equal', color: kanbanPriorityColor('medium') },
  high: { label: 'High', icon: 'i-lucide-chevrons-up', color: kanbanPriorityColor('high') },
  urgent: { label: 'Urgent', icon: 'i-lucide-flame', color: kanbanPriorityColor('urgent') }
}

export function priorityMeta(priority: string): { label: string; icon: string; color: string } {
  return PRIORITY_META[priority as KanbanPriority] ?? PRIORITY_META.none
}

export const priorityItems: PriorityFieldItem[] = (
  Object.keys(PRIORITY_META) as KanbanPriority[]
).map((value) => ({
  label: PRIORITY_META[value].label,
  value,
  icon: PRIORITY_META[value].icon,
  color: PRIORITY_META[value].color
}))

const EFFORT_OPTIONS: { value: ReasoningEffort; label: string }[] = [
  { value: 'ultracode', label: 'Ultracode' },
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' }
]

/** `max` / `ultracode` are Claude-only; other brands (and an unset agent) see the rest. */
export function effortChoices(
  agent: Pick<AgentConfig, 'brand'> | undefined
): { value: ReasoningEffort; label: string }[] {
  if (agent?.brand === 'claude') return EFFORT_OPTIONS
  return EFFORT_OPTIONS.filter((option) => option.value !== 'max' && option.value !== 'ultracode')
}

export function effortOptionLabel(effort: string): string {
  return EFFORT_OPTIONS.find((option) => option.value === effort)?.label ?? effort
}

export function formatKanbanTimestamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export interface KanbanCardFieldSource {
  columns: MaybeRefOrGetter<KanbanColumn[]>
  /** Card being edited, or null while creating. Excluded from card-dependency items. */
  taskId?: MaybeRefOrGetter<string | null | undefined>
  workstream?: MaybeRefOrGetter<string>
  agentId?: MaybeRefOrGetter<string>
  repo?: MaybeRefOrGetter<string>
}

// The return is a bag of computed lists; spelling it out adds noise without a
// second consumer of the type.
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useKanbanCardFields(source: KanbanCardFieldSource) {
  const kanban = useKanbanStore()
  const settingsStore = useSettingsStore()
  const workspaceStore = useWorkspaceStore()
  const { agents, isAgentAvailable, getAgentById } = useAgentConfig()
  // Antigravity and Kiro discovery is lazy (each spawns a process). Both the
  // read view and the editor mount only while the slideout is open.
  onMounted(() => ensureLazyCatalogsLoaded())

  const columns = computed(() => toValue(source.columns))
  const taskId = computed(() => toValue(source.taskId) ?? null)
  const workstream = computed(() => toValue(source.workstream) ?? '')
  const agentId = computed(() => toValue(source.agentId) ?? '')
  const repo = computed(() => toValue(source.repo) ?? '')

  const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
  const workstreamConfig = computed(() => kanban.workstreamConfig)
  const forceAssignment = computed(() => workstreamConfig.value.forceAssignment)
  const pluralTypeName = computed(() => `${workstreamConfig.value.typeName.toLowerCase()}s`)

  const statusItems = computed<StatusFieldItem[]>(() =>
    columns.value.map((column) => ({ label: column.title, value: column.id }))
  )

  const cardCountsByWs = computed(() => {
    const counts = new Map<string, number>()
    for (const c of kanban.allCards) {
      if (c.workstream) counts.set(c.workstream, (counts.get(c.workstream) ?? 0) + 1)
    }
    return counts
  })

  function workstreamDesc(entry: {
    tag: string
    description?: string
    integrationBranch?: string
  }): string | undefined {
    const count = cardCountsByWs.value.get(entry.tag) ?? 0
    const parts: string[] = [`${count} ${count === 1 ? 'card' : 'cards'}`]
    if (entry.integrationBranch) parts.push(entry.integrationBranch)
    if (entry.description) parts.push(entry.description)
    return parts.join(' · ')
  }

  const workstreamItems = computed<WorkstreamFieldItem[]>(() => {
    const streams = kanban.workstreams.map((entry) => ({
      label: `${entry.tag} · ${entry.name}`,
      description: workstreamDesc(entry),
      value: entry.tag,
      color: entry.color
    }))
    return forceAssignment.value
      ? streams
      : [{ label: 'No workstream', value: NO_WORKSTREAM, color: undefined }, ...streams]
  })

  const dependsOnItems = computed<WorkstreamFieldItem[]>(() =>
    kanban.workstreams
      .filter((entry) => entry.tag !== workstream.value)
      .map((entry) => ({
        label: `${entry.tag} · ${entry.name}`,
        description: workstreamDesc(entry),
        value: entry.tag,
        color: entry.color
      }))
  )

  const columnTitleById = computed(() => {
    const map = new Map<string, string>()
    for (const col of columns.value) map.set(col.id, col.title)
    return map
  })

  const cardDependsOnItems = computed<CardDepFieldItem[]>(() =>
    kanban.allCards
      .filter((card) => card.taskId !== taskId.value)
      .map((card) => {
        const meta: string[] = []
        const colTitle = columnTitleById.value.get(card.status)
        if (colTitle) meta.push(colTitle)
        if (card.priority && card.priority !== 'none') meta.push(priorityMeta(card.priority).label)
        return {
          label: card.title,
          description: meta.join(' · ') || undefined,
          value: card.taskId,
          wsId: card.workstreamId,
          wsColor: kanban.workstreamByTag(card.workstream)?.color
        }
      })
  )

  const selectedAgent = computed<AgentConfig | undefined>(() =>
    agentId.value ? getAgentById(agentId.value) : undefined
  )

  const agentItems = computed<AgentFieldItem[]>(() => {
    const groups = new Map<string, AgentConfig[]>()
    for (const agent of agents.value) {
      const key = agent.brand ?? 'other'
      const list = groups.get(key)
      if (list) list.push(agent)
      else groups.set(key, [agent])
    }
    const items: AgentFieldItem[] = [
      { label: 'Default — chosen at kickoff', value: NO_AGENT, icon: 'i-lucide-sparkles' }
    ]
    for (const [brand, list] of groups) {
      items.push({ type: 'label', label: agentBrandLabel(brand) })
      for (const agent of list) {
        const available = isAgentAvailable(agent)
        items.push({
          label: agent.label,
          description: available ? agent.model : `${agent.model} · not installed`,
          value: agent.id,
          icon: agent.icon,
          disabled: !available
        })
      }
    }
    return items
  })

  const agentLeadingIcon = computed(() => selectedAgent.value?.icon ?? 'i-lucide-sparkles')

  const effortItems = computed<EffortFieldItem[]>(() => [
    { label: 'Default', value: NO_EFFORT },
    ...effortChoices(selectedAgent.value)
  ])

  // Hide effort when the chosen agent's CLI can't take it (e.g. Cursor, Pi).
  // An unset agent still shows the field — kickoff picks the agent later.
  const effortEnabled = computed(() => selectedAgent.value?.supportsEffort !== false)

  const labelItems = computed<LabelFieldItem[]>(() => {
    const labels = new Set<string>()
    for (const card of kanban.allCards) {
      for (const label of card.labels) {
        const trimmed = label.trim()
        if (trimmed) labels.add(trimmed)
      }
    }
    return [...labels]
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
      .map((label) => ({ label, value: label }))
  })

  const isMultiRoot = computed(() => workspaceStore.isMultiRoot)

  /** Resolve a stored `card.repo` (folder name or legacy folder id) to its display name. */
  function resolveRepoLabel(value: string | undefined): string {
    return resolveWorkspaceRepoLabel(value, workspaceStore.folders)
  }

  /**
   * Workspace folders for the Repo selector (spec-kanban-v2 V10). Preserves any
   * already-stored repo value not present in the active workspace so editing a
   * card never silently clears it.
   */
  const repoItems = computed<RepoFieldItem[]>(() => {
    const items: RepoFieldItem[] = [{ label: 'No repo', value: NO_REPO }]
    const seen = new Set<string>()
    for (const folder of workspaceStore.folders) {
      seen.add(folder.name)
      items.push({
        label: folder.name,
        description: folder.available ? folder.path : `${folder.path} · unavailable`,
        value: folder.name,
        disabled: !folder.available && folder.name !== repo.value
      })
    }
    const current = repo.value.trim()
    if (current && !seen.has(current)) {
      const byId = workspaceStore.folders.find((f) => f.id === current)
      items.push({
        label: byId ? byId.name : current,
        description: byId ? byId.path : 'Not in current workspace',
        value: current
      })
    }
    return items
  })

  /** Whether `effort` is still in the list the agent (or an unset agent) accepts. */
  function acceptsStoredEffort(nextAgentId: string, effort: string): boolean {
    if (!effort) return true
    const agent = nextAgentId ? getAgentById(nextAgentId) : undefined
    return effortChoices(agent).some((option) => option.value === effort)
  }

  return {
    statusItems,
    statusMeta: kanbanStatusMeta,
    priorityItems,
    priorityMeta,
    workstreamsEnabled,
    workstreamConfig,
    forceAssignment,
    pluralTypeName,
    workstreamItems,
    dependsOnItems,
    cardDependsOnItems,
    agentItems,
    selectedAgent,
    agentLeadingIcon,
    effortItems,
    effortEnabled,
    labelItems,
    isMultiRoot,
    repoItems,
    resolveRepoLabel,
    acceptsStoredEffort
  }
}
