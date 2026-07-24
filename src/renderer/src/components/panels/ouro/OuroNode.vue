<template>
  <div
    class="ouro-node min-w-[160px] max-w-[220px] rounded-md border bg-elevated px-3 py-2 shadow-sm"
    :class="selected ? 'border-primary ring-1 ring-primary/40' : 'border-default'"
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
import { computed } from 'vue'
import { Handle, Position, type NodeProps } from '@vue-flow/core'
import type { LoopNode, LoopNodeKind } from '@shared/loop'
import { kindMeta } from './nodeKinds'
import type { OuroNodeData } from './graphMapper'

const props = defineProps<NodeProps<OuroNodeData>>()

const loop = computed<LoopNode | undefined>(() => props.data?.loop)

const meta = computed(() => kindMeta((props.type as LoopNodeKind) || loop.value?.kind || 'task'))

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
    case 'task':
      return n.prompt.trim() || n.executorId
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
