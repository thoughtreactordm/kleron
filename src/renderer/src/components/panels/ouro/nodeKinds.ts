// ---------------------------------------------------------------------------
// Ouro canvas — node-kind metadata + factory defaults (LM-13)
// ---------------------------------------------------------------------------

import {
  LOOP_EXECUTOR_IDS,
  type LoopNode,
  type LoopNodeKind,
  type LoopNodePosition
} from '@shared/loop'

export interface OuroKindMeta {
  kind: LoopNodeKind
  label: string
  description: string
  icon: string
  /** Tailwind text color token class for the kind chip. */
  accentClass: string
}

export const OURO_KIND_META: readonly OuroKindMeta[] = [
  {
    kind: 'task',
    label: 'Task',
    description: 'Run a prompt on an executor',
    icon: 'i-lucide-bot',
    accentClass: 'text-primary'
  },
  {
    kind: 'guard',
    label: 'Guard',
    description: 'Deterministic + LLM judge gate',
    icon: 'i-lucide-shield-check',
    accentClass: 'text-warning'
  },
  {
    kind: 'branch',
    label: 'Branch',
    description: 'Route on a prior verdict',
    icon: 'i-lucide-git-branch',
    accentClass: 'text-info'
  },
  {
    kind: 'loop-back',
    label: 'Loop Back',
    description: 'Jump back to a target node',
    icon: 'i-lucide-rotate-ccw',
    accentClass: 'text-secondary'
  },
  {
    kind: 'board-source',
    label: 'Board Source',
    description: 'Pull kanban cards from a column',
    icon: 'i-lucide-kanban',
    accentClass: 'text-success'
  },
  {
    kind: 'human',
    label: 'Human',
    description: 'Checkpoint for approve / reject',
    icon: 'i-lucide-user-round',
    accentClass: 'text-primary'
  },
  {
    kind: 'notify',
    label: 'Notify',
    description: 'Toast, push, or alarm',
    icon: 'i-lucide-bell',
    accentClass: 'text-error'
  }
] as const

const META_BY_KIND = new Map(OURO_KIND_META.map((m) => [m.kind, m]))

export function kindMeta(kind: LoopNodeKind): OuroKindMeta {
  return META_BY_KIND.get(kind) ?? OURO_KIND_META[0]!
}

export function defaultLabelFor(kind: LoopNodeKind): string {
  return kindMeta(kind).label
}

/** Mint a new {@link LoopNode} of `kind` at `position`. */
export function createDefaultNode(kind: LoopNodeKind, position: LoopNodePosition): LoopNode {
  const id = crypto.randomUUID()
  const label = defaultLabelFor(kind)
  const base = { id, label, position }

  switch (kind) {
    case 'task':
      return {
        ...base,
        kind: 'task',
        prompt: '',
        executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
      }
    case 'guard':
      return {
        ...base,
        kind: 'guard',
        guard: {
          deterministic: [],
          onTrigger: 'pause',
          message: ''
        }
      }
    case 'branch':
      return {
        ...base,
        kind: 'branch',
        routes: {}
      }
    case 'loop-back':
      return {
        ...base,
        kind: 'loop-back',
        targetNodeId: ''
      }
    case 'board-source':
      return {
        ...base,
        kind: 'board-source',
        sourceStatus: 'todo',
        stageStatuses: ['in-progress', 'in-review', 'done']
      }
    case 'human':
      return {
        ...base,
        kind: 'human',
        prompt: ''
      }
    case 'notify':
      return {
        ...base,
        kind: 'notify',
        message: '',
        channel: 'toast'
      }
  }
}
