// tools/dispatcher.ts — CORE tool routing for the http loop: read/write/edit/
// list/bash, the workspace executors the session permission-gates + surfaces.
// The session looks up a tool's metadata (gating + rich-UI surface) via `getTool`
// and runs it via `dispatchToolCall`, which turns a thrown error into an error
// result the model sees rather than crashing the loop.
//
// The shared Kleron MCP tools (kanban/wiki/preview/workstream + parity verbs)
// dispatch separately via `dispatchKleronTool` in `src/main/kleron-tools` — kept out of
// this module so the core-tool path stays free of the electron-bound service
// graph the registry pulls in. See [[kra-runtime-design]] Q5.

import { CORE_TOOLS, type CoreTool, type ToolExecContext, type ToolResult } from './coreTools'

export type { ToolResult }

const REGISTRY = new Map<string, CoreTool>(CORE_TOOLS.map((tool) => [tool.name, tool]))

/** Tool metadata (mutating?, surface, schema) for a model-requested CORE tool, if known. */
export function getTool(name: string): CoreTool | undefined {
  return REGISTRY.get(name)
}

/** Execute a resolved CORE tool call, normalizing both unknown tools and thrown errors. */
export async function dispatchToolCall(
  name: string,
  input: Record<string, unknown>,
  ctx: ToolExecContext
): Promise<ToolResult> {
  const tool = REGISTRY.get(name)
  if (!tool) {
    return { content: `Unknown tool '${name}'.`, isError: true }
  }
  try {
    return { content: await tool.execute(input, ctx), isError: false }
  } catch (err) {
    // surfaced: becomes the tool's error result
    return { content: err instanceof Error ? err.message : String(err), isError: true }
  }
}
