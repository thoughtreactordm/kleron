// tools/dispatcher.ts — tool name → implementation registry (core tools now;
// the shared Kleron MCP tool registry lands in card 5). The session looks up a
// tool's metadata (for permission gating + the rich-UI surface) via `getTool`
// and runs it via `dispatchToolCall`, which turns a thrown error into an error
// result the model sees rather than crashing the loop.

import { CORE_TOOLS, type CoreTool, type ToolExecContext } from './coreTools'

export interface ToolResult {
  content: string
  isError: boolean
}

const REGISTRY = new Map<string, CoreTool>(CORE_TOOLS.map((tool) => [tool.name, tool]))

/** Tool metadata (mutating?, surface, schema) for a model-requested name, if known. */
export function getTool(name: string): CoreTool | undefined {
  return REGISTRY.get(name)
}

/** Execute a resolved tool call, normalizing both unknown tools and thrown errors. */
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
    return { content: err instanceof Error ? err.message : String(err), isError: true }
  }
}
