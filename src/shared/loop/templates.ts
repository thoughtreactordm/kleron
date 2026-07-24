// ---------------------------------------------------------------------------
// Ouro — starter loop templates (LM-21)
// ---------------------------------------------------------------------------
// Canonical graph recipes shipped as `.kleron/loops/<id>.ouro.json` and used by
// "New Ouro from template". Electron-free for vitest.
// ---------------------------------------------------------------------------

import { LOOP_EXECUTOR_IDS } from './executor'
import type { LoopEdge, LoopGraphCreate, LoopNode } from './types'

/** Stable catalog ids for built-in starters. */
export type OuroTemplateId = 'fix-until-green' | 'card-pipeline' | 'review-loop'

export interface OuroTemplateMeta {
  id: OuroTemplateId
  /** Display name in the picker / shipped graph. */
  name: string
  /** One-line description for the template picker. */
  description: string
  /** Lucide icon for the picker. */
  icon: string
}

export interface OuroTemplateInstantiateOptions {
  /** Override the created graph name (defaults to the template name). */
  name?: string
  /** Override the created graph id / filename slug. */
  id?: string
  /** Mint fresh node/edge ids (defaults to a counter-based id — override in renderer with crypto.randomUUID). */
  mintId?: () => string
  /**
   * When true (default), remint every node/edge id so clones of the shipped
   * templates never collide with the project files of the same name.
   */
  remintIds?: boolean
}

export const OURO_TEMPLATES: readonly OuroTemplateMeta[] = [
  {
    id: 'fix-until-green',
    name: 'Fix until green',
    description: 'Task → Guard → Branch → LoopBack until tests/lint pass (convergence).',
    icon: 'i-lucide-refresh-cw'
  },
  {
    id: 'card-pipeline',
    name: 'Card pipeline',
    description: 'BoardSource pulls kanban cards and walks them through stages.',
    icon: 'i-lucide-kanban'
  },
  {
    id: 'review-loop',
    name: 'Review loop',
    description: 'Task → Human checkpoint → Branch; reject/edit loops back.',
    icon: 'i-lucide-user-round-check'
  }
] as const

const META_BY_ID = new Map(OURO_TEMPLATES.map((t) => [t.id, t]))

/** Look up template picker metadata (unknown ids → undefined). */
export function ouroTemplateMeta(id: string | undefined | null): OuroTemplateMeta | undefined {
  if (!id) return undefined
  return META_BY_ID.get(id as OuroTemplateId)
}

/**
 * Build a {@link LoopGraphCreate} for a starter template.
 * Throws when `templateId` is unknown.
 */
export function instantiateOuroTemplate(
  templateId: OuroTemplateId | string,
  opts: OuroTemplateInstantiateOptions = {}
): LoopGraphCreate {
  const meta = ouroTemplateMeta(templateId)
  if (!meta) throw new Error(`Unknown Ouro template "${templateId}".`)

  const recipe = recipeFor(meta.id)
  const remint = opts.remintIds !== false
  const mintId =
    opts.mintId ??
    (() => {
      let n = 0
      return () => `n${++n}`
    })()

  const built = remint ? remintGraph(recipe, mintId) : recipe

  return {
    id: opts.id?.trim() || (remint ? undefined : meta.id),
    name: opts.name?.trim() || meta.name,
    description: meta.description,
    nodes: built.nodes,
    edges: built.edges,
    defaults: built.defaults,
    entryNodeId: built.entryNodeId
  }
}

/** Canonical on-disk payload for shipping under `.kleron/loops/<id>.ouro.json`. */
export function shippedOuroTemplateGraph(templateId: OuroTemplateId): LoopGraphCreate {
  return instantiateOuroTemplate(templateId, { remintIds: false, id: templateId })
}

// ── Recipes (stable logical ids) ─────────────────────────────────────────────

interface Recipe {
  nodes: LoopNode[]
  edges: LoopEdge[]
  defaults: LoopGraphCreate['defaults']
  entryNodeId: string
}

function recipeFor(id: OuroTemplateId): Recipe {
  switch (id) {
    case 'fix-until-green':
      return fixUntilGreen()
    case 'card-pipeline':
      return cardPipeline()
    case 'review-loop':
      return reviewLoop()
  }
}

/** Convergence: keep fixing until tests/lint are green or the cap trips. */
function fixUntilGreen(): Recipe {
  const nodes: LoopNode[] = [
    {
      id: 'task-fix',
      kind: 'task',
      label: 'Fix failures',
      position: { x: 0, y: 0 },
      prompt:
        'Investigate failing tests and lint. Fix the code until the suite is green. Prefer small, focused changes.',
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    {
      id: 'guard-green',
      kind: 'guard',
      label: 'Green?',
      position: { x: 280, y: 0 },
      guard: {
        deterministic: [
          { kind: 'testsPass', label: 'Tests must pass' },
          { kind: 'lintErrors', max: 0, label: 'No lint errors' },
          { kind: 'iterations', max: 8, label: 'Iteration cap' }
        ],
        judge: {
          model: 'ollama:qwen3:8b',
          rubric:
            'Return stop only when tests and lint are green and the change is complete. Return continue if more work remains. Escalate if stuck.',
          returns: ['continue', 'stop', 'escalate']
        },
        onTrigger: 'pause',
        message: 'Still not green — pausing for a checkpoint.'
      }
    },
    {
      id: 'branch-verdict',
      kind: 'branch',
      label: 'Verdict',
      position: { x: 560, y: 0 },
      routes: {
        continue: 'loop-back',
        stop: 'notify-done',
        escalate: 'notify-stuck'
      },
      defaultTargetId: 'loop-back'
    },
    {
      id: 'loop-back',
      kind: 'loop-back',
      label: 'Try again',
      position: { x: 560, y: 180 },
      targetNodeId: 'task-fix',
      maxIterations: 8
    },
    {
      id: 'notify-done',
      kind: 'notify',
      label: 'All green',
      position: { x: 820, y: -80 },
      message: 'Fix-until-green: suite is green.',
      channel: 'toast'
    },
    {
      id: 'notify-stuck',
      kind: 'notify',
      label: 'Stuck',
      position: { x: 820, y: 80 },
      message: 'Fix-until-green: escalated — needs human attention.',
      channel: 'alarm'
    }
  ]

  const edges: LoopEdge[] = [
    { id: 'e-task-guard', source: 'task-fix', target: 'guard-green' },
    { id: 'e-guard-branch', source: 'guard-green', target: 'branch-verdict' },
    {
      id: 'e-branch-continue',
      source: 'branch-verdict',
      target: 'loop-back',
      kind: 'branch',
      label: 'continue'
    },
    {
      id: 'e-branch-stop',
      source: 'branch-verdict',
      target: 'notify-done',
      kind: 'branch',
      label: 'stop'
    },
    {
      id: 'e-branch-escalate',
      source: 'branch-verdict',
      target: 'notify-stuck',
      kind: 'branch',
      label: 'escalate'
    },
    { id: 'e-loop-task', source: 'loop-back', target: 'task-fix' }
  ]

  return {
    nodes,
    edges,
    defaults: {
      maxIterations: 10,
      tokenBudget: 200_000,
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    entryNodeId: 'task-fix'
  }
}

/** Board-driven: pull cards from a column and advance stages each lap. */
function cardPipeline(): Recipe {
  const nodes: LoopNode[] = [
    {
      id: 'board',
      kind: 'board-source',
      label: 'Board source',
      position: { x: 0, y: 0 },
      sourceStatus: 'todo',
      stageStatuses: ['in-progress', 'in-review', 'done']
    },
    {
      id: 'task-card',
      kind: 'task',
      label: 'Work card',
      position: { x: 280, y: 0 },
      prompt:
        'Work the active kanban card (title + body are in context). Implement the card, keep changes focused, and summarize what you did.',
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    {
      id: 'guard-card',
      kind: 'guard',
      label: 'Quality gate',
      position: { x: 560, y: 0 },
      guard: {
        deterministic: [
          { kind: 'testsPass', label: 'Tests must pass' },
          { kind: 'lintErrors', max: 0, label: 'No lint errors' }
        ],
        onTrigger: 'pause',
        message: 'Card quality gate failed — pause for review.'
      }
    },
    {
      id: 'human-card',
      kind: 'human',
      label: 'Approve stage',
      position: { x: 840, y: 0 },
      prompt: 'Approve to advance this card to the next board stage, or reject to stop the run.'
    },
    {
      id: 'loop-board',
      kind: 'loop-back',
      label: 'Next stage / card',
      position: { x: 840, y: 180 },
      targetNodeId: 'board',
      maxIterations: 30
    }
  ]

  const edges: LoopEdge[] = [
    { id: 'e-board-task', source: 'board', target: 'task-card' },
    { id: 'e-task-guard', source: 'task-card', target: 'guard-card' },
    { id: 'e-guard-human', source: 'guard-card', target: 'human-card' },
    { id: 'e-human-loop', source: 'human-card', target: 'loop-board' },
    { id: 'e-loop-board', source: 'loop-board', target: 'board' }
  ]

  return {
    nodes,
    edges,
    defaults: {
      maxIterations: 30,
      tokenBudget: 300_000,
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    entryNodeId: 'board'
  }
}

/** Human-gated review: approve finishes; reject/edit loops. */
function reviewLoop(): Recipe {
  const nodes: LoopNode[] = [
    {
      id: 'task-review',
      kind: 'task',
      label: 'Draft review',
      position: { x: 0, y: 0 },
      prompt:
        'Review the current changes. Summarize risks, test gaps, and suggested fixes. Keep the write-up concise.',
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT
    },
    {
      id: 'human-review',
      kind: 'human',
      label: 'Human review',
      position: { x: 280, y: 0 },
      prompt: 'Approve the review, reject it, or edit-and-continue with notes.',
      decisions: ['approve', 'reject', 'edit-and-continue']
    },
    {
      id: 'branch-review',
      kind: 'branch',
      label: 'Decision',
      position: { x: 560, y: 0 },
      routes: {
        approve: 'notify-approved',
        reject: 'loop-review',
        'edit-and-continue': 'loop-review'
      },
      defaultTargetId: 'loop-review'
    },
    {
      id: 'loop-review',
      kind: 'loop-back',
      label: 'Revise',
      position: { x: 560, y: 180 },
      targetNodeId: 'task-review',
      maxIterations: 6
    },
    {
      id: 'notify-approved',
      kind: 'notify',
      label: 'Approved',
      position: { x: 820, y: 0 },
      message: 'Review loop: approved.',
      channel: 'toast'
    }
  ]

  const edges: LoopEdge[] = [
    { id: 'e-task-human', source: 'task-review', target: 'human-review' },
    { id: 'e-human-branch', source: 'human-review', target: 'branch-review' },
    {
      id: 'e-branch-approve',
      source: 'branch-review',
      target: 'notify-approved',
      kind: 'branch',
      label: 'approve'
    },
    {
      id: 'e-branch-reject',
      source: 'branch-review',
      target: 'loop-review',
      kind: 'branch',
      label: 'reject'
    },
    {
      id: 'e-branch-edit',
      source: 'branch-review',
      target: 'loop-review',
      kind: 'branch',
      label: 'edit-and-continue'
    },
    { id: 'e-loop-task', source: 'loop-review', target: 'task-review' }
  ]

  return {
    nodes,
    edges,
    defaults: { maxIterations: 8, tokenBudget: 150_000, executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT },
    entryNodeId: 'task-review'
  }
}

// ── Remint helpers ───────────────────────────────────────────────────────────

function remintGraph(recipe: Recipe, mintId: () => string): Recipe {
  const idMap = new Map<string, string>()
  for (const node of recipe.nodes) {
    idMap.set(node.id, mintId())
  }

  const nodes = recipe.nodes.map((node) => remapNode(node, idMap))
  const edges = recipe.edges.map((edge) => ({
    ...edge,
    id: mintId(),
    source: mapId(edge.source, idMap),
    target: mapId(edge.target, idMap)
  }))

  return {
    nodes,
    edges,
    defaults: recipe.defaults,
    entryNodeId: mapId(recipe.entryNodeId, idMap)
  }
}

function mapId(id: string, idMap: Map<string, string>): string {
  return idMap.get(id) ?? id
}

function remapNode(node: LoopNode, idMap: Map<string, string>): LoopNode {
  const id = mapId(node.id, idMap)
  switch (node.kind) {
    case 'loop-back':
      return { ...node, id, targetNodeId: mapId(node.targetNodeId, idMap) }
    case 'branch': {
      const routes: typeof node.routes = {}
      for (const [key, target] of Object.entries(node.routes)) {
        if (target) routes[key] = mapId(target, idMap)
      }
      return {
        ...node,
        id,
        routes,
        ...(node.defaultTargetId ? { defaultTargetId: mapId(node.defaultTargetId, idMap) } : {})
      }
    }
    default:
      return { ...node, id }
  }
}
