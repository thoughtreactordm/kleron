// toolResult.ts — the normalized result every tool returns: the core agentic
// tools in http-agentic and the Kleron tools here share it.

/** An image a tool wants the model to actually look at. */
export interface ToolResultImage {
  /** Raw base64 — no `data:` prefix. */
  base64: string
  mimeType: string
}

/** The normalized result every tool (core + Kleron) returns to the loop. */
export interface ToolResult {
  /** Text injected back into the model's context as the tool-role reply. */
  content: string
  isError: boolean
  /**
   * Optional image blocks (WS14-9's artifact screenshot). Consumed by the MCP
   * server, which turns them into `type: 'image'` content blocks the CLI brands
   * render into the model's context, and by the in-process http-agentic loop,
   * which forwards them only to a vision model (`visionInput`). Every other
   * model sees `content` alone, so a tool that attaches one must keep `content`
   * self-sufficient.
   */
  images?: ToolResultImage[]
}
