// toolGate.ts — the per-run ledger behind a `ToolGate` (WS31-9, spec-familiar
// §14.1 items 3 and 6).
//
// A hook that never fires is fail-open too (Codex silently skips an untrusted
// `-c` hook), so every tool the run's stream reports as finished must be
// covered by a gate decision. How the two are matched differs per brand,
// because only Claude's hook `tool_use_id` is the id its stream reports
// (checked live on 2026-10-25):
// - 'ids'   — Claude: the stream's `tool_use_id` must have a decision.
// - 'count' — Codex (hook `exec-…` vs stream `item_N`) and Cursor (hook UUID
//             vs stream `call-…`): finished tools may never outnumber the
//             distinct calls the gate decided. Weaker than ids, but a hook
//             that never fires decides nothing, so the first tool trips it.
// - 'none'  — Kiro and the HTTP brands gate in-process, on the only path a
//             tool can take, so there is no hook to go missing.
//
// Electron-free, so it stays unit-testable.

import type { AgentBrand } from '../../shared/adapters/types'
import type {
  PermissionHandler,
  ToolGate,
  ToolGateCall,
  ToolGateVerdict
} from '../../shared/permissions'

export type ToolGateLedger = 'ids' | 'count' | 'none'

/** How a brand's finished tools are matched to gate decisions. */
export function ledgerFor(brand: AgentBrand): ToolGateLedger {
  // agy's hook carries the ACP tool-call id on every call (WS40-8, WS40-10).
  if (brand === 'claude' || brand === 'antigravity') return 'ids'
  if (brand === 'openai' || brand === 'cursor') return 'count'
  return 'none'
}

/**
 * Tools a brand runs without firing any hook, which are not counted against
 * the 'count' ledger. Cursor's `getMcpTools` only returns an MCP tool's schema
 * before the model calls it (checked live on 2026.10.22).
 */
const HOOKLESS_TOOLS: Partial<Record<AgentBrand, ReadonlySet<string>>> = {
  cursor: new Set(['getMcpTools'])
}

/**
 * Wrap a decide function in the run's ledger. A throw is a deny. A call whose
 * `toolUseId` was already decided for the same tool gets the first verdict back
 * without a second decision, so paired hooks and the `can_use_tool` backup
 * never spend a grant twice. Another tool under that id is decided on its own:
 * Cursor's edit hooks first as `Read`, then as `Write`, with one id.
 */
export function createToolGate(
  decide: (call: ToolGateCall) => ToolGateVerdict,
  ledger: ToolGateLedger,
  brand?: AgentBrand
): ToolGate {
  const byId = new Map<string, Map<string, ToolGateVerdict>>()
  const hookless = (brand && HOOKLESS_TOOLS[brand]) || undefined
  let anonymous = 0
  let finished = 0
  return {
    decide(call) {
      const decided = call.toolUseId ? byId.get(call.toolUseId) : undefined
      const prior = decided?.get(call.tool)
      if (prior) return prior
      let verdict: ToolGateVerdict
      try {
        verdict = decide(call)
      } catch (err) {
        // surfaced: a gate failure becomes a refusal verdict carrying the reason
        const reason = err instanceof Error ? err.message : String(err)
        verdict = { allow: false, reason: `Refused: Kleron's policy gate failed (${reason}).` }
      }
      if (decided) decided.set(call.tool, verdict)
      else if (call.toolUseId) byId.set(call.toolUseId, new Map([[call.tool, verdict]]))
      else anonymous++
      return verdict
    },
    covers(callId, tool) {
      if (ledger === 'none') return true
      if (ledger === 'ids') return !!callId && byId.has(callId)
      if (tool && hookless?.has(tool)) return true
      finished++
      return finished <= byId.size + anonymous
    }
  }
}

/**
 * Claude's `can_use_tool` backup (spec-familiar §14.1 item 6): a gated
 * session runs in `default` mode and answers each permission request from the
 * gate. The hook already decided the same `tool_use_id`, so this returns that
 * verdict; a request the hook never saw is decided here instead, never
 * silently allowed.
 */
export function toolGatePermissionHandler(gate: ToolGate, cwd: string): PermissionHandler {
  return async ({ request }) => {
    const verdict = gate.decide({
      tool: request.toolName,
      input: request.toolInput,
      cwd,
      toolUseId: request.toolUseId
    })
    return verdict.allow
      ? { requestId: request.requestId, behavior: 'allow', updatedInput: request.toolInput }
      : { requestId: request.requestId, behavior: 'deny', message: verdict.reason }
  }
}

/**
 * What a gated run's prompt must say up front, per brand. Kiro's ACP reply
 * carries no reason, so its model only sees "The user rejected this tool
 * call." (spec-familiar §14.1 item 5); the inbox item carries the real reason.
 * Every other brand shows the model the gate's own reason.
 */
export function gatedRunPromptNote(brand: AgentBrand): string | undefined {
  if (brand !== 'kiro') return undefined
  return (
    'When a tool call is rejected, Kleron policy refused it, and it may have been ' +
    'queued for the owner’s approval. Do not retry it. Carry on with the rest of ' +
    'the work without it.'
  )
}
