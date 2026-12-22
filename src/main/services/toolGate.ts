// Per-run tool-gate ledger matching finished tools to gate decisions per brand.
import { createRepeatCollapser, serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import type { AgentBrand } from '../../shared/adapters/types'

const gateDrops = createRepeatCollapser(60_000)
import type {
  PermissionHandler,
  ToolGate,
  ToolGateCall,
  ToolGateVerdict
} from '../../shared/permissions'

export type ToolGateLedger = 'ids' | 'count' | 'none'

export function ledgerFor(brand: AgentBrand): ToolGateLedger {
  if (brand === 'claude' || brand === 'antigravity') return 'ids'
  if (brand === 'openai' || brand === 'cursor') return 'count'
  return 'none'
}

/**
 * Tools a brand runs without firing any hook, which are not counted against the 'count' ledger.
 * Cursor's `getMcpTools` only returns an MCP tool's schema before the model calls it (checked
 * live on 2026.10.22).
 */
const HOOKLESS_TOOLS: Partial<Record<AgentBrand, ReadonlySet<string>>> = {
  cursor: new Set(['getMcpTools'])
}

/**
 * A throw is a deny. A repeated `toolUseId` for the same tool gets the first verdict, so paired
 * hooks never spend a grant twice.
 * Another tool under that id is decided on its own: Cursor's edit hooks fire as `Read`, then
 * `Write`, with one id.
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
        recordDiagnostic({
          level: 'warn',
          tag: 'gate:tool-refused',
          msg: 'policy gate failed; the tool call is refused',
          data: {
            tool: call.tool,
            brand: brand ?? null,
            toolUseId: call.toolUseId ?? null,
            error: serializeError(err)
          }
        })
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
      if (ledger === 'ids') {
        const covered = !!callId && byId.has(callId)
        if (!covered) {
          const { report, repeats } = gateDrops(`uncovered-ids\u0000${brand ?? ''}`, Date.now())
          if (report) {
            recordDiagnostic({
              level: 'warn',
              tag: 'gate:uncovered',
              msg: 'a finished tool has no gate decision',
              data: {
                ledger,
                brand: brand ?? null,
                tool: tool ?? null,
                callId: callId ?? null,
                ...(repeats ? { repeats } : {})
              }
            })
          }
        }
        return covered
      }
      if (tool && hookless?.has(tool)) return true
      finished++
      const covered = finished <= byId.size + anonymous
      if (!covered) {
        const { report, repeats } = gateDrops(`uncovered-count\u0000${brand ?? ''}`, Date.now())
        if (report) {
          recordDiagnostic({
            level: 'warn',
            tag: 'gate:uncovered',
            msg: 'finished tools outnumber gate decisions',
            data: {
              ledger,
              brand: brand ?? null,
              tool: tool ?? null,
              callId: callId ?? null,
              finished,
              decided: byId.size + anonymous,
              ...(repeats ? { repeats } : {})
            }
          })
        }
      }
      return covered
    }
  }
}

/**
 * The hook already decided the same `tool_use_id`, so this returns that verdict. A request the
 * hook never saw is decided here, never silently allowed.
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
 * Kiro's ACP reply carries no reason, so its model only sees "The user rejected this tool call."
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
