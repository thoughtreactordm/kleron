// tools/dispatcher.ts — tool name → implementation (core tools + Kleron MCP
// tools), brand-agnostic. The loop calls `dispatchToolCall()` for each
// tool_call the model emits.
//
// SKELETON: no tools are registered yet (card 3 wires the core read/write/edit/
// list/bash tools; card 5 wires the shared Kleron tool registry). The no-tool
// path never invokes this — it exists to define the seam the loop will call.

import type { ToolCall } from '../request'

export interface ToolResult {
  callId: string
  content: string
  isError: boolean
}

/**
 * Execute a model-requested tool call. SKELETON: always errors, since no tools
 * exist yet — the loop's no-tool path never reaches this.
 */
export async function dispatchToolCall(call: ToolCall): Promise<ToolResult> {
  return {
    callId: call.id,
    content: `Tool '${call.function.name}' is not available yet (pending cards 3/5).`,
    isError: true
  }
}
