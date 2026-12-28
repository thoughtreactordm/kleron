// Core tool routing for the http loop. `dispatchToolCall` turns a thrown error into an error result
// the model sees rather than crashing the loop.
// The shared Kleron MCP tools dispatch through `dispatchKleronTool` in `src/main/kleron-tools`, so this
// path stays free of the electron-bound service graph that registry pulls in.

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
