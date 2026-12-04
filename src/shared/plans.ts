// =============================================================================
// Agent Planning proposals (spec-spec-to-ship §v1 B-lite, K10, K41, K43).
// =============================================================================
// A planner hands its plan over once with `kleron_plan_propose`. Kleron writes
// the plan section into the spec, records the proposal as the planning card's
// pending plan (per-project chat.db), and raises the approval: a `plan` ask
// for a squad job, an `agent:plan` chat event for a chat run. Approval cuts
// the cards (WS43-10).
// =============================================================================

/** The lanes a planned card can be cut into (K41). */
export const PLAN_LANES = ['todo', 'agent-todo'] as const
export type PlanLane = (typeof PLAN_LANES)[number]

/**
 * Most cards one proposal may carry (spec open question 4). Until K11's
 * too-big escalation exists, a bigger plan is cut into phases: plan the first
 * now, and leave the rest as a card for the next planning pass.
 */
export const PLAN_CARDS_MAX = 12
/** Longest plan body, in characters. */
export const PLAN_MARKDOWN_MAX = 20_000
/** Longest card body, in characters. */
export const PLAN_CARD_BODY_MAX = 4_000

/** One card a plan proposes, as stored: its anchor already resolved to a `specRef`. */
export interface PlanCard {
  title: string
  body: string
  /** The spec anchor the card implements: the plan section's, unless the planner cited another. */
  specRef: string
  lane: PlanLane
  /** 0-based indexes into the plan's `cards` of the cards this one waits on, all earlier ones. */
  dependsOn: number[]
}

/** Where the approval was raised, so a replacing proposal can withdraw it. */
export type PlanRaisedIn =
  { kind: 'squad'; jobId: string; askId: string } | { kind: 'chat'; conversationId: string }

/** A planning card's proposal, waiting for the owner (one per card). */
export interface PendingPlan {
  /** Unique per proposal: a card or ask holding an older id is stale. */
  id: string
  /** The planning card. */
  taskId: string
  /** The wiki doc the plan section was written to. */
  spec: string
  /** True when Kleron created `spec` as a new `plan-<slug>` doc (K10). */
  createdDoc: boolean
  /** The plan section's own `specRef`: `<spec>#^<block id>`. */
  anchor: string
  /** The section it was written under, when the planner named one. */
  under?: string
  title: string
  markdown: string
  cards: PlanCard[]
  raisedIn: PlanRaisedIn
  proposedAt: number
}

/** Carried by an `agent:plan` StreamEvent: the inline approval card (K44, WS43-10) reads the rest from the pending plan. */
export interface AgentPlanPayload {
  planId: string
  taskId: string
  spec: string
  anchor: string
  title: string
  cardCount: number
}

// ── Approval (WS43-10, K41, K44, K47) ────────────────────────────────────────

/** A card ticked at approval: its index in the plan's `cards`, and the lane the owner left it in. */
export interface PlanPick {
  index: number
  lane: PlanLane
}

/** The pending plan an answer acts on. `spaceId` names a Hub ask's space; omitted, the visible space. */
export interface PlanTarget {
  taskId: string
  planId: string
  spaceId?: string
}

export interface PlanApproveRequest extends PlanTarget {
  picks: PlanPick[]
}

export interface PlanRejectRequest extends PlanTarget {
  note: string
}

/** What the approval component shows for a plan: still open, or how it ended. */
export type PlanApprovalView =
  | { state: 'pending'; plan: PendingPlan }
  /** The planning card is Done with the cards this plan cut (K47). */
  | { state: 'approved'; planned: string[] }
  /** A newer proposal for the card took its place. */
  | { state: 'replaced' }
  /** Rejected, or its card is gone. */
  | { state: 'closed' }

/** What the planning prompt is told about the card it plans. */
export interface PlanningSubject {
  taskId: string
  /** The card's `specRef` (`doc#anchor`), when it points at a spec section or phase. */
  specRef?: string
  /** The card's workstream tag, whose spec (if any) is where a new plan section goes. */
  workstream?: string
  /** The workstream's spec doc, when the caller already knows it. */
  workstreamSpec?: string
}

/**
 * The planning prompt (spec-spec-to-ship §v1 B-lite, K6, K10), shared by a
 * squad planning job's brief and the squad-off planning chat (K9), so both
 * plan the same way. Markdown lines, without a heading.
 */
export function planningPrompt(s: PlanningSubject): string[] {
  const spec = s.specRef?.trim()
  const wsSpec = s.workstreamSpec?.trim()
  const ws = s.workstream?.trim()
  const where = spec
    ? `It points at \`${spec}\`: cut that section (or phase) into cards. Read the section and what it depends on, plan under it (\`anchor\`), and keep to its scope.`
    : 'It points at no spec section: expand the idea. Work out what it means in this codebase, then plan it.'
  const docHint = spec
    ? `\`spec\` is \`${spec.split('#')[0]}\` and \`anchor\` the section it cites.`
    : wsSpec
      ? `\`spec\` is \`${wsSpec}\`, the workstream's spec; leave \`anchor\` out to add a new section.`
      : ws
        ? `\`spec\` is workstream ${ws}'s spec (\`kleron_workstream_list\` names it). With none, name a new doc and Kleron creates \`plan-<slug>\` for it.`
        : 'With no spec to plan in, name a new doc and Kleron creates `plan-<slug>` for it.'
  return [
    `Plan card \`${s.taskId}\`. Don't work it: no code, no commits, no file edits.`,
    '',
    where,
    '',
    '1. Read the card (`kleron_kanban_get_card`), its spec section or the workstream spec (`kleron_wiki_read`), and the related cards in the workstream (`kleron_kanban_list_cards`). Read the code the plan touches.',
    '2. Write one plan section: small and concrete. Say what changes, in what order, and cite the files by workspace-relative path. No restating the spec.',
    `3. Propose the cards: each one a reviewable unit with what "done" means, an \`anchor\` (a heading of your plan, or the spec heading, \`^block-id\` or decision id it implements), a \`lane\` (\`agent-todo\` for work an agent can take alone, \`todo\` for the owner's) and \`dependsOn\` for the cards it waits on. At most ${PLAN_CARDS_MAX}: a bigger plan proposes its first phase plus a card to plan the rest.`,
    `4. Call \`kleron_plan_propose\` exactly once, with \`taskId\` \`${s.taskId}\`. ${docHint}`,
    '',
    'Never create, move or edit cards yourself: the owner approves the plan, and approval cuts the cards and closes this one. After `kleron_plan_propose` returns, stop, with one line saying the plan is waiting for approval.'
  ]
}
