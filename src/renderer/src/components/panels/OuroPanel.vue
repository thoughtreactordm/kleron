<template>
  <DockviewProviders>
    <div class="flex h-full w-full flex-col overflow-hidden bg-default">
      <OuroToolbar
        :graphs="graphs"
        :graph-id="activeGraphId"
        :graph-name="activeGraph?.name ?? null"
        :has-project="!!appStore.currentProject"
        :dirty="dirty"
        :saving="saving"
        :status="statusMessage"
        @select="onSelectGraph"
        @create="onCreateGraph"
        @from-template="onFromTemplate"
        @save="onSave"
        @rename="onRename"
      />

      <div
        v-if="!appStore.currentProject"
        class="flex flex-1 items-center justify-center"
      >
        <PanelEmpty
          icon="i-lucide-orbit"
          title="Open a project"
          description="Loop graphs live in .kleron/loops/ — open a project to edit them."
        />
      </div>

      <div
        v-else-if="!activeGraph"
        class="flex flex-1 items-center justify-center"
      >
        <PanelEmpty
          icon="i-lucide-workflow"
          title="No loop selected"
          description="Create a blank loop, start from a template, or pick one from the toolbar."
        >
          <template #action>
            <div class="flex flex-wrap items-center justify-center gap-2">
              <UButton
                icon="i-lucide-plus"
                size="sm"
                @click="onCreateGraph"
              >
                New loop
              </UButton>
              <UButton
                icon="i-lucide-layout-template"
                size="sm"
                color="neutral"
                variant="soft"
                @click="onFromTemplate"
              >
                New from template
              </UButton>
              <UButton
                icon="i-lucide-book-open"
                size="sm"
                color="neutral"
                variant="ghost"
                @click="onOpenDocs"
              >
                Ouro docs
              </UButton>
            </div>
          </template>
        </PanelEmpty>
      </div>

      <div
        v-else
        class="flex min-h-0 flex-1"
      >
        <OuroPalette @add="onAddNode" />

        <div class="relative min-w-0 flex-1">
          <VueFlow
            v-model:nodes="flowNodes"
            v-model:edges="flowEdges"
            class="ouro-flow h-full w-full"
            :node-types="nodeTypes"
            :default-edge-options="defaultEdgeOptions"
            :connection-mode="ConnectionMode.Loose"
            :min-zoom="0.25"
            :max-zoom="2"
            :nodes-draggable="!runLive"
            :nodes-connectable="!runLive"
            :elements-selectable="true"
            fit-view-on-init
            @node-click="onNodeClick"
            @pane-click="onPaneClick"
            @connect="onConnect"
            @nodes-change="onNodesChange"
            @edges-change="onEdgesChange"
          >
            <Background
              :gap="16"
              :size="1"
              pattern-color="var(--ui-border)"
            />
            <MiniMap
              pannable
              zoomable
              mask-color="color-mix(in srgb, var(--ui-bg) 70%, transparent)"
              node-color="var(--ui-bg-elevated)"
              node-stroke-color="var(--ui-border)"
            />
            <Controls position="bottom-left" />
          </VueFlow>

          <OuroRunOverlay
            :state="runState"
            :active-node-id="runActiveNodeId"
            :trace="runTrace"
            :token-cap="runCaps.tokenBudget"
            :cost-cap="runCaps.costBudgetUsd"
            :can-start="canStart"
            :can-kill="canKill"
            :starting="runStarting"
            :killing="runKilling"
            :dirty="dirty"
            :error="runStatusError"
            :gate="checkpointGate"
            :deciding="checkpointDeciding"
            :decide-error="checkpointDecideError"
            @start="onStartRun"
            @kill="onKillRun"
            @decide="onCheckpointDecide"
          />

          <OuroAlarmModal
            :open="alarmOpen"
            :title="checkpointGate?.title"
            :reason="checkpointGate?.reason"
            @dismiss="dismissAlarm"
          />
        </div>

        <OuroInspector
          :node="selectedLoopNode"
          :targets="inspectorTargets"
          :entry-node-id="activeGraph.entryNodeId"
          :pending-branch-label="pendingBranchLabel"
          @update="onInspectorUpdate"
          @delete="onDeleteSelected"
          @set-entry="onSetEntry"
          @pending-branch-label="pendingBranchLabel = $event"
        />
      </div>

      <!-- Create loop — Electron has no window.prompt() -->
      <UModal
        v-model:open="createOpen"
        title="New loop"
        :ui="{ footer: 'justify-end' }"
      >
        <template #body>
          <UFormField label="Name">
            <UInput
              v-model="createName"
              placeholder="e.g. Nightly review"
              autofocus
              class="w-full"
              @keydown.enter="confirmCreateGraph"
            />
          </UFormField>
        </template>
        <template #footer>
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="createOpen = false"
          />
          <UButton
            label="Create"
            color="primary"
            :disabled="!createName.trim()"
            :loading="creating"
            @click="confirmCreateGraph"
          />
        </template>
      </UModal>

      <!-- New from template (LM-21) -->
      <UModal
        v-model:open="templateOpen"
        title="New Ouro from template"
        description="Clone a starter graph into .kleron/loops/."
        :ui="{ footer: 'justify-end' }"
      >
        <template #body>
          <div class="flex flex-col gap-3">
            <UFormField label="Name">
              <UInput
                v-model="templateName"
                placeholder="Loop name"
                class="w-full"
                @keydown.enter="confirmCreateFromTemplate"
              />
            </UFormField>
            <div class="flex flex-col gap-2">
              <button
                v-for="tmpl in ouroTemplates"
                :key="tmpl.id"
                type="button"
                class="flex items-start gap-3 rounded-md border px-3 py-2.5 text-left transition-colors"
                :class="
                  selectedTemplateId === tmpl.id
                    ? 'border-primary bg-primary/10'
                    : 'border-default hover:bg-elevated'
                "
                @click="onSelectTemplate(tmpl.id)"
              >
                <UIcon
                  :name="tmpl.icon"
                  class="mt-0.5 size-4 shrink-0 text-muted"
                />
                <span class="min-w-0">
                  <span class="type-item-title block text-default">{{ tmpl.name }}</span>
                  <span class="type-supporting block text-dimmed">{{ tmpl.description }}</span>
                </span>
              </button>
            </div>
            <UButton
              icon="i-lucide-book-open"
              size="xs"
              color="neutral"
              variant="link"
              class="self-start px-0"
              @click="onOpenDocs"
            >
              Read the Ouro docs
            </UButton>
          </div>
        </template>
        <template #footer>
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="templateOpen = false"
          />
          <UButton
            label="Create"
            color="primary"
            :disabled="!selectedTemplateId || !templateName.trim()"
            :loading="creatingFromTemplate"
            @click="confirmCreateFromTemplate"
          />
        </template>
      </UModal>

      <!-- Discard unsaved — Electron has no window.confirm() -->
      <UModal
        v-model:open="discardOpen"
        title="Discard changes?"
        :ui="{ footer: 'justify-end' }"
      >
        <template #body>
          <p class="text-sm text-default">You have unsaved changes in this loop. Discard them?</p>
        </template>
        <template #footer>
          <UButton
            label="Keep editing"
            color="neutral"
            variant="ghost"
            @click="resolveDiscard(false)"
          />
          <UButton
            label="Discard"
            color="error"
            @click="resolveDiscard(true)"
          />
        </template>
      </UModal>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, markRaw, nextTick, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import {
  ConnectionMode,
  MarkerType,
  VueFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeMouseEvent
} from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import {
  OURO_TEMPLATES,
  instantiateOuroTemplate,
  type CheckpointDecisionInput,
  type LoopGraph,
  type LoopNode,
  type LoopNodeKind,
  type OuroTemplateId
} from '@shared/loop'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsStore } from '@renderer/stores/settings'
import { resolveOuroBudgetCaps, useOuroRun } from '@renderer/composables/useOuroRun'
import { useOuroCheckpoint } from '@renderer/composables/useOuroCheckpoint'
import { useOuroTemplateRequest } from '@renderer/composables/useOuroTemplateRequest'
import { useWikiPanel } from '@renderer/composables/useWikiPanel'
import DockviewProviders from './DockviewProviders.vue'
import PanelEmpty from './_shared/PanelEmpty.vue'
import OuroToolbar from './ouro/OuroToolbar.vue'
import OuroPalette from './ouro/OuroPalette.vue'
import OuroInspector from './ouro/OuroInspector.vue'
import OuroNode from './ouro/OuroNode.vue'
import OuroRunOverlay from './ouro/OuroRunOverlay.vue'
import OuroAlarmModal from './ouro/OuroAlarmModal.vue'
import { createDefaultNode } from './ouro/nodeKinds'
import { pickHandleIds } from './ouro/handleRouting'
import {
  serializeCanvas,
  toFlowEdges,
  toFlowNodes,
  toPlain,
  type OuroNodeData
} from './ouro/graphMapper'
import { OURO_ACTIVE_NODE_KEY, OURO_NODE_STATUSES_KEY } from './ouro/ouroRunKeys'

const appStore = useAppStore()
const settingsStore = useSettingsStore()
const { openWiki } = useWikiPanel()
const { pending: pendingTemplatePicker, consume: consumeTemplateRequest } = useOuroTemplateRequest()

const graphs = ref<LoopGraph[]>([])
const activeGraphId = ref<string | null>(null)
const activeGraph = ref<LoopGraph | null>(null)
// Vue Flow's GraphNode/Node domAttributes diverge across deps — use a loose bag.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const flowNodes = ref<any[]>([])
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const flowEdges = ref<any[]>([])
const selectedNodeId = ref<string | null>(null)
const pendingBranchLabel = ref('')
const dirty = ref(false)
const saving = ref(false)
const statusMessage = ref('')
/** Ignore Vue Flow churn (fit-view / rehydrate) so Save does not immediately flip back to Unsaved. */
let suppressDirty = false

const createOpen = ref(false)
const createName = ref('Untitled loop')
const creating = ref(false)
const templateOpen = ref(false)
const templateName = ref('')
const selectedTemplateId = ref<OuroTemplateId | null>(null)
const creatingFromTemplate = ref(false)
const ouroTemplates = OURO_TEMPLATES
const discardOpen = ref(false)
let pendingDiscardAction: (() => void) | null = null

const {
  runId: ouroRunId,
  state: runState,
  activeNodeId: runActiveNodeId,
  nodeStatuses: runNodeStatuses,
  trace: runTrace,
  caps: runCaps,
  canStart,
  canKill,
  starting: runStarting,
  killing: runKilling,
  statusError: runStatusError,
  live: runLive,
  start: startRun,
  kill: killRun
} = useOuroRun({
  graphId: activeGraphId,
  dirty,
  resolveCaps: () =>
    resolveOuroBudgetCaps(activeGraph.value?.defaults, {
      tokenBudget: settingsStore.get('ouro.tokenBudget'),
      costBudgetUsd: settingsStore.get('ouro.costBudgetUsd')
    })
})

const {
  gate: checkpointGate,
  alarmOpen,
  deciding: checkpointDeciding,
  decideError: checkpointDecideError,
  decide: decideCheckpoint,
  dismissAlarm
} = useOuroCheckpoint({
  graph: activeGraph,
  runId: ouroRunId,
  state: runState
})

provide(OURO_NODE_STATUSES_KEY, runNodeStatuses)
provide(OURO_ACTIVE_NODE_KEY, runActiveNodeId)

async function onCheckpointDecide(input: CheckpointDecisionInput): Promise<void> {
  await decideCheckpoint(input)
}

/** Highlight inbound edges to the active node while a run is live / recent. */
function syncEdgeHighlight(): void {
  const activeId = runActiveNodeId.value
  let changed = false
  const next = flowEdges.value.map((edge) => {
    const isActive = !!activeId && edge.target === activeId
    const isBranch = (edge.data as { kind?: string } | undefined)?.kind === 'branch'
    const nextClass = isActive ? 'ouro-edge-active' : undefined
    const nextAnimated = isBranch || isActive
    if (edge.class === nextClass && edge.animated === nextAnimated) return edge
    changed = true
    return {
      ...edge,
      animated: nextAnimated,
      class: nextClass
    }
  })
  if (changed) flowEdges.value = next
}

watch(runActiveNodeId, syncEdgeHighlight)

/** Run `action` now, or after the user confirms discard when dirty. */
function guardDirty(action: () => void): void {
  if (!dirty.value) {
    action()
    return
  }
  pendingDiscardAction = action
  discardOpen.value = true
}

function resolveDiscard(confirmed: boolean): void {
  discardOpen.value = false
  const action = pendingDiscardAction
  pendingDiscardAction = null
  if (confirmed) action?.()
}

const nodeTypes = {
  task: markRaw(OuroNode),
  guard: markRaw(OuroNode),
  branch: markRaw(OuroNode),
  'loop-back': markRaw(OuroNode),
  'board-source': markRaw(OuroNode),
  human: markRaw(OuroNode),
  notify: markRaw(OuroNode)
}

const defaultEdgeOptions = {
  markerEnd: MarkerType.ArrowClosed
}

/** Keep edge handles facing their peers as nodes move. */
function syncEdgeHandles(): void {
  const byId = new Map(
    flowNodes.value.map((n) => [
      n.id,
      {
        x: n.position.x,
        y: n.position.y,
        width: (n as { dimensions?: { width?: number } }).dimensions?.width,
        height: (n as { dimensions?: { height?: number } }).dimensions?.height
      }
    ])
  )
  let changed = false
  const next = flowEdges.value.map((edge) => {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (!source || !target) return edge
    const handles = pickHandleIds(source, target)
    if (edge.sourceHandle === handles.sourceHandle && edge.targetHandle === handles.targetHandle) {
      return edge
    }
    changed = true
    return {
      ...edge,
      sourceHandle: handles.sourceHandle,
      targetHandle: handles.targetHandle
    }
  })
  if (changed) flowEdges.value = next
}

function loopData(node: { data?: unknown } | undefined): LoopNode | null {
  const data = node?.data as OuroNodeData | undefined
  return data?.loop ?? null
}

const selectedLoopNode = computed<LoopNode | null>(() => {
  if (!selectedNodeId.value) return null
  return loopData(flowNodes.value.find((x) => x.id === selectedNodeId.value))
})

const inspectorTargets = computed(() =>
  flowNodes.value.map((n) => {
    const loop = loopData(n)
    return {
      id: n.id,
      label: loop?.label || (typeof n.label === 'string' ? n.label : n.id)
    }
  })
)

let unsubLoopChanged: (() => void) | null = null

watch(
  () => appStore.currentProject?.path,
  () => {
    activeGraphId.value = null
    activeGraph.value = null
    flowNodes.value = []
    flowEdges.value = []
    selectedNodeId.value = null
    dirty.value = false
    void refreshGraphs()
  }
)

onMounted(() => {
  void refreshGraphs()
  unsubLoopChanged = window.api.onLoopChanged(() => {
    void refreshGraphs({ keepSelection: true })
  })
  tryOpenPendingTemplate()
})

onUnmounted(() => {
  unsubLoopChanged?.()
})

async function refreshGraphs(opts?: { keepSelection?: boolean }): Promise<void> {
  if (!appStore.currentProject) {
    graphs.value = []
    return
  }
  try {
    graphs.value = await window.api.loopListGraphs()
  } catch {
    graphs.value = []
    statusMessage.value = 'Failed to list loops'
    return
  }

  if (opts?.keepSelection && activeGraphId.value && !dirty.value) {
    const next = graphs.value.find((g) => g.id === activeGraphId.value)
    if (next) {
      loadGraphIntoCanvas(next)
      return
    }
  }

  if (activeGraphId.value && !graphs.value.some((g) => g.id === activeGraphId.value)) {
    activeGraphId.value = null
    activeGraph.value = null
    flowNodes.value = []
    flowEdges.value = []
  }
}

function loadGraphIntoCanvas(graph: LoopGraph): void {
  suppressDirty = true
  activeGraph.value = toPlain(graph)
  activeGraphId.value = graph.id
  flowNodes.value = toFlowNodes(graph.nodes) as Node[]
  flowEdges.value = toFlowEdges(graph.edges, graph.nodes) as Edge[]
  selectedNodeId.value = null
  dirty.value = false
  statusMessage.value = graph.id
  syncEdgeHighlight()
  void nextTick(() => {
    syncEdgeHandles()
    suppressDirty = false
  })
}

async function loadGraphById(id: string): Promise<void> {
  try {
    const graph = await window.api.loopGetGraph(id)
    if (!graph) {
      statusMessage.value = 'Loop not found'
      return
    }
    loadGraphIntoCanvas(graph)
  } catch (err) {
    statusMessage.value = err instanceof Error ? err.message : 'Failed to load loop'
  }
}

function clearCanvas(): void {
  activeGraphId.value = null
  activeGraph.value = null
  flowNodes.value = []
  flowEdges.value = []
  selectedNodeId.value = null
  dirty.value = false
}

function onSelectGraph(id: string | null): void {
  if (!id) {
    guardDirty(clearCanvas)
    return
  }
  if (id === activeGraphId.value) return
  guardDirty(() => {
    void loadGraphById(id)
  })
}

function onCreateGraph(): void {
  if (!appStore.currentProject) return
  guardDirty(() => {
    createName.value = 'Untitled loop'
    createOpen.value = true
  })
}

function onFromTemplate(): void {
  if (!appStore.currentProject) return
  guardDirty(() => {
    openTemplatePicker()
  })
}

function openTemplatePicker(preferredId?: OuroTemplateId): void {
  const first = preferredId ?? ouroTemplates[0]?.id ?? null
  selectedTemplateId.value = first
  templateName.value = first
    ? (ouroTemplates.find((t) => t.id === first)?.name ?? 'Untitled loop')
    : 'Untitled loop'
  templateOpen.value = true
}

function onSelectTemplate(id: OuroTemplateId): void {
  selectedTemplateId.value = id
  const meta = ouroTemplates.find((t) => t.id === id)
  if (meta) templateName.value = meta.name
}

function onOpenDocs(): void {
  const root = appStore.currentProject?.path
  if (!root) return
  openWiki(`${root}/.kleron/wiki/ouro.md`)
}

async function confirmCreateGraph(): Promise<void> {
  const name = createName.value.trim()
  if (!name || creating.value) return
  creating.value = true
  try {
    const created = await window.api.loopCreateGraph({ name })
    graphs.value = await window.api.loopListGraphs()
    loadGraphIntoCanvas(created)
    createOpen.value = false
    statusMessage.value = `Created ${created.id}`
  } catch (err) {
    statusMessage.value = err instanceof Error ? err.message : 'Failed to create loop'
  } finally {
    creating.value = false
  }
}

async function confirmCreateFromTemplate(): Promise<void> {
  const templateId = selectedTemplateId.value
  const name = templateName.value.trim()
  if (!templateId || !name || creatingFromTemplate.value) return
  creatingFromTemplate.value = true
  try {
    const payload = instantiateOuroTemplate(templateId, {
      name,
      // Unique slug so clones never collide with shipped starter files.
      id: `${templateId}-${crypto.randomUUID().slice(0, 8)}`,
      mintId: () => crypto.randomUUID()
    })
    const created = await window.api.loopCreateGraph(payload)
    graphs.value = await window.api.loopListGraphs()
    loadGraphIntoCanvas(created)
    templateOpen.value = false
    statusMessage.value = `Created ${created.id} from ${templateId}`
  } catch (err) {
    statusMessage.value = err instanceof Error ? err.message : 'Failed to create from template'
  } finally {
    creatingFromTemplate.value = false
  }
}

function tryOpenPendingTemplate(): void {
  if (!consumeTemplateRequest()) return
  if (!appStore.currentProject) {
    statusMessage.value = 'Open a project to use templates'
    return
  }
  guardDirty(() => {
    openTemplatePicker()
  })
}

watch(pendingTemplatePicker, (pending) => {
  if (pending) tryOpenPendingTemplate()
})

function onRename(name: string): void {
  if (!activeGraph.value) return
  activeGraph.value = { ...activeGraph.value, name }
  dirty.value = true
}

function markDirty(): void {
  if (suppressDirty) return
  dirty.value = true
}

function onAddNode(kind: LoopNodeKind): void {
  if (!activeGraph.value) return
  const offset = flowNodes.value.length * 24
  const loop = createDefaultNode(kind, { x: 80 + offset, y: 80 + offset })
  const [flowNode] = toFlowNodes([loop])
  if (!flowNode) return
  flowNodes.value = [...flowNodes.value, flowNode as Node]
  selectedNodeId.value = loop.id
  if (!activeGraph.value.entryNodeId) {
    activeGraph.value = { ...activeGraph.value, entryNodeId: loop.id }
  }
  markDirty()
}

function onNodeClick(evt: NodeMouseEvent): void {
  selectedNodeId.value = evt.node.id
}

function onPaneClick(): void {
  selectedNodeId.value = null
}

function onConnect(connection: Connection): void {
  if (!connection.source || !connection.target) return
  const sourceNode = flowNodes.value.find((n) => n.id === connection.source)
  const targetNode = flowNodes.value.find((n) => n.id === connection.target)
  const isBranch = sourceNode?.type === 'branch'
  const label = isBranch ? pendingBranchLabel.value.trim() || undefined : undefined
  const id = `e-${connection.source}-${connection.target}-${crypto.randomUUID().slice(0, 8)}`
  const routed =
    sourceNode && targetNode
      ? pickHandleIds(
          {
            x: sourceNode.position.x,
            y: sourceNode.position.y,
            width: (sourceNode as { dimensions?: { width?: number } }).dimensions?.width,
            height: (sourceNode as { dimensions?: { height?: number } }).dimensions?.height
          },
          {
            x: targetNode.position.x,
            y: targetNode.position.y,
            width: (targetNode as { dimensions?: { width?: number } }).dimensions?.width,
            height: (targetNode as { dimensions?: { height?: number } }).dimensions?.height
          }
        )
      : { sourceHandle: 'h-right' as const, targetHandle: 'h-left' as const }
  const edge: Edge = {
    id,
    source: connection.source,
    target: connection.target,
    // Prefer geometry-based sides so the path exits a real handle marker.
    // Fall back to the handle the user dragged from when nodes are missing.
    sourceHandle: routed.sourceHandle ?? connection.sourceHandle ?? undefined,
    targetHandle: routed.targetHandle ?? connection.targetHandle ?? undefined,
    label,
    data: { kind: isBranch ? 'branch' : 'flow' },
    animated: isBranch,
    markerEnd: MarkerType.ArrowClosed
  }
  flowEdges.value = [...flowEdges.value, edge]
  if (isBranch && label) pendingBranchLabel.value = ''
  markDirty()
  syncEdgeHighlight()
}

function onNodesChange(changes: NodeChange[]): void {
  // Position / selection / remove are applied by v-model; we only track dirty.
  // Ignore in-drag position ticks — only commit dirty when a drag ends, or on add/remove.
  if (changes.some((c) => c.type === 'remove' || c.type === 'add')) {
    markDirty()
  }
  if (changes.some((c) => c.type === 'position' && c.dragging === false)) {
    markDirty()
  }
  if (changes.some((c) => c.type === 'position')) {
    syncEdgeHandles()
  }
  for (const c of changes) {
    if (c.type === 'remove' && c.id === selectedNodeId.value) {
      selectedNodeId.value = null
    }
    if (c.type === 'position' && c.dragging === false) {
      const n = flowNodes.value.find((x) => x.id === c.id)
      const loop = loopData(n)
      if (loop && n) {
        loop.position = { x: n.position.x, y: n.position.y }
        n.data = { loop: toPlain(loop) }
      }
    }
  }
}

function onEdgesChange(changes: EdgeChange[]): void {
  if (changes.some((c) => c.type === 'remove' || c.type === 'add')) {
    markDirty()
  }
}

function onInspectorUpdate(node: LoopNode): void {
  flowNodes.value = flowNodes.value.map((n) => {
    if (n.id !== node.id) return n
    return {
      ...n,
      label: node.label ?? n.label,
      data: { loop: toPlain(node) } satisfies OuroNodeData
    }
  })
  markDirty()
}

function onDeleteSelected(): void {
  if (!selectedNodeId.value) return
  const id = selectedNodeId.value
  flowNodes.value = flowNodes.value.filter((n) => n.id !== id)
  flowEdges.value = flowEdges.value.filter((e) => e.source !== id && e.target !== id)
  if (activeGraph.value?.entryNodeId === id) {
    activeGraph.value = { ...activeGraph.value, entryNodeId: undefined }
  }
  selectedNodeId.value = null
  markDirty()
}

function onSetEntry(isEntry: boolean): void {
  if (!activeGraph.value || !selectedNodeId.value) return
  activeGraph.value = {
    ...activeGraph.value,
    entryNodeId: isEntry ? selectedNodeId.value : undefined
  }
  markDirty()
}

async function onSave(): Promise<void> {
  if (!activeGraph.value || !activeGraphId.value) return
  saving.value = true
  statusMessage.value = 'Saving…'
  try {
    const payload = serializeCanvas(
      activeGraph.value,
      flowNodes.value as Array<Node<OuroNodeData>>,
      flowEdges.value
    )
    const updated = await window.api.loopUpdateGraph(activeGraphId.value, {
      name: payload.name,
      description: payload.description ?? null,
      nodes: payload.nodes,
      edges: payload.edges,
      defaults: payload.defaults,
      entryNodeId: payload.entryNodeId ?? null
    })
    loadGraphIntoCanvas(updated)
    graphs.value = await window.api.loopListGraphs()
    statusMessage.value = 'Saved'
  } catch (err) {
    statusMessage.value = err instanceof Error ? err.message : 'Save failed'
  } finally {
    saving.value = false
  }
}

async function onStartRun(): Promise<void> {
  if (dirty.value) {
    statusMessage.value = 'Save before starting a run'
    return
  }
  statusMessage.value = 'Starting run…'
  await startRun()
  statusMessage.value = runStatusError.value ?? (runLive.value ? 'Run live' : 'Run started')
}

async function onKillRun(): Promise<void> {
  statusMessage.value = 'Killing run…'
  await killRun()
  statusMessage.value = runStatusError.value ?? 'Run killed'
}
</script>
