<template>
  <div
    class="ouro-node min-w-[160px] max-w-[220px] rounded-md border bg-elevated px-3 py-2 shadow-sm transition-[box-shadow,border-color] duration-200"
    :class="chromeClass"
  >
    <Handle
      type="target"
      :position="Position.Left"
      class="!h-2.5 !w-2.5 !border-default !bg-primary"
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

    <p
      v-if="subtitle"
      class="type-supporting text-dimmed mt-1 truncate"
      :title="subtitle"
    >
      {{ subtitle }}
    </p>

    <Handle
      type="source"
      :position="Position.Right"
      class="!h-2.5 !w-2.5 !border-default !bg-primary"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import { Handle, Position, type NodeProps } from '@vue-flow/core'
import { loopExecutorLabel, type LoopNode, type LoopNodeKind } from '@shared/loop'
import { kindMeta } from './nodeKinds'
import type { OuroNodeData } from './graphMapper'
import { nodeStatusClasses, type NodeRunStatus } from './runOverlay'
import { OURO_NODE_STATUSES_KEY } from './ouroRunKeys'

const props = defineProps<NodeProps<OuroNodeData>>()

const statuses = inject(OURO_NODE_STATUSES_KEY, ref<Record<string, NodeRunStatus>>({}))

const loop = computed<LoopNode | undefined>(() => props.data?.loop)

const runStatus = computed<NodeRunStatus>(() => statuses.value[props.id] ?? 'idle')

const meta = computed(() => kindMeta((props.type as LoopNodeKind) || loop.value?.kind || 'task'))

const chromeClass = computed(() => nodeStatusClasses(runStatus.value, !!props.selected))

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
