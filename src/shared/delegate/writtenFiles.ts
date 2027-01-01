// The files a subagent's tool calls write, read from its recorded steps. Shared
// by the chat card and by the post-write checks, so both name the same files.

const WRITE_TOOL_PATTERN = /write|edit|file_change|replace/i
const PATH_KEYS = ['file_path', 'path', 'notebook_path', 'TargetFile', 'AbsolutePath'] as const

/** The file a tool call names, if it names one. */
export function toolTarget(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  for (const key of PATH_KEYS) {
    const value = (input as Record<string, unknown>)[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return undefined
}

export function isWriteTool(toolName: string | undefined): boolean {
  return !!toolName && WRITE_TOOL_PATTERN.test(toolName)
}
