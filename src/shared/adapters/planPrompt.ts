/**
 * Emulated plan-mode prompt — prepended to the outgoing user turn for brands
 * whose adapter declares `planFlow: 'emulated'` (used from Phase 2).
 *
 * Unlike Claude's harness-enforced plan mode, this is prompt-level discipline;
 * the blocking `kleron_propose_plan` MCP tool provides the approval gate.
 */
export function buildEmulatedPlanPrompt(): string {
  return [
    '<kleron_plan_mode>',
    'You are in PLAN MODE. Rules:',
    '1. Do NOT create, modify, or delete any files, and do not run state-changing commands. Read-only exploration only.',
    '2. Research the codebase as needed, then design an implementation plan.',
    '3. When the plan is ready, call the `kleron_propose_plan` tool with the complete plan as markdown.',
    '4. The tool result tells you whether the user approved. If rejected, revise per the feedback and call it again.',
    '5. Do not begin implementation in this turn even if approved; wait for the next user instruction.',
    '</kleron_plan_mode>'
  ].join('\n')
}
