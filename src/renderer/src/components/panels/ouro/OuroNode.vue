<template>
  <div
    class="ouro-node min-w-[160px] max-w-[220px] rounded-md border bg-elevated px-3 py-2 shadow-sm transition-[box-shadow,border-color] duration-200"
    :class="chromeClass"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
  >
    <!-- One port per side; Vue Flow Loose mode treats each as in or out. -->
    <Handle
      v-for="side in HANDLE_SIDES"
      :id="handleId(side)"
      :key="side"
      type="source"
      :position="sideToPosition(side)"
      class="ouro-node__handle !h-2.5 !w-2.5 !border-default !bg-primary"
      :class="{ 'ouro-node__handle--active': isHandleActive(handleId(side)) }"
    />

    <div class="flex items-center gap-2 min-w-0">
      <UIcon
        :name="meta.icon"
        class="size-3.5 shrink-0"
        :class="meta.accentClass"
      />
      <div class="min-w-0 flex-1">
        <p class="type-micro text-muted truncate">{{ meta.label }}</p>
        <p class="type-item-title text-toned truncate">{{ displayLabel }}</p>
      </div>
      <span
        v-if="runStatus !== 'idle'"
        class="type-micro shrink-0 capitalize"
        :class="statusLabelClass"
      >
        {{ runStatus.replace('-', ' ') }}
      </span>
    </div>

    <UTooltip
      v-if="subtitle"
      :text="subtitle"
    >
      <p class="type-supporting text-dimmed mt-1 truncate">
        {{ subtitle }}
      </p>
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { Handle, useVueFlow, type NodeProps } from '@vue-flow/core'
import { loopExecutorLabel, type LoopNode, type LoopNodeKind } from '@shared/loop'
import { kindMeta } from './nodeKinds'
import type { OuroNodeData } from './graphMapper'
import { nodeStatusClasses, type NodeRunStatus } from './runOverlay'
import { OURO_NODE_STATUSES_KEY } from './ouroRunKeys'
import { HANDLE_SIDES, handleId, sideToPosition } from './handleRouting'

const props = defineProps<NodeProps<OuroNodeData>>()

const statuses = inject(OURO_NODE_STATUSES_KEY, ref<Record<string, NodeRunStatus>>({}))
const { getEdges } = useVueFlow()
const hovered = ref(false)

const loop = computed<LoopNode | undefined>(() => props.data?.loop)

const runStatus = computed<NodeRunStatus>(() => statuses.value[props.id] ?? 'idle')

const meta = computed(() => kindMeta((props.type as LoopNodeKind) || loop.value?.kind || 'task'))

const chromeClass = computed(() => [
  nodeStatusClasses(runStatus.value, !!props.selected),
  hovered.value ? 'ouro-node--hovered' : ''
])

const activeHandles = computed(() => {
  const ids = new Set<string>()
  for (const edge of getEdges.value) {
    if (edge.source === props.id && edge.sourceHandle) ids.add(edge.sourceHandle)
    if (edge.target === props.id && edge.targetHandle) ids.add(edge.targetHandle)
  }
  return ids
})

function isHandleActive(id: string): boolean {
  return activeHandles.value.has(id)
}

const statusLabelClass = computed(() => {
  switch (runStatus.value) {
    case 'running':
      return 'text-info'
    case 'awaiting-remote':
      return 'text-secondary'
    case 'paused':
      return 'text-warning'
    case 'done':
      return 'text-success'
    case 'failed':
      return 'text-error'
    default:
      return 'text-muted'
  }
})

const displayLabel = computed(() => {
  const n = loop.value
  if (!n) return meta.value.label
  if (n.label?.trim()) return n.label
  return meta.value.label
})

const subtitle = computed((): string => {
  const n = loop.value
  if (!n) return ''
  switch (n.kind) {
    case 'task': {
      const exec = loopExecutorLabel(n.executorId)
      const prompt = n.prompt.trim()
      return prompt ? `${exec} · ${prompt}` : exec
    }
    case 'guard':
      return n.guard.onTrigger + (n.guard.message ? ` · ${n.guard.message}` : '')
    case 'branch': {
      const keys = Object.keys(n.routes)
      return keys.length ? keys.join(', ') : 'no routes'
    }
    case 'loop-back':
      return n.targetNodeId ? `→ ${n.targetNodeId.slice(0, 8)}` : 'no target'
    case 'board-source':
      return n.sourceStatus + (n.workstream ? ` · ${n.workstream}` : '')
    case 'human':
      return n.prompt.trim() || 'checkpoint'
    case 'notify':
      return `${n.channel}${n.message ? ` · ${n.message}` : ''}`
    default:
      return ''
  }
})
</script>
