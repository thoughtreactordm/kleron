// The normalized result that the core http-agentic tools and the Kleron tools both return.

/** An image a tool wants the model to actually look at. */
export interface ToolResultImage {
  /** Raw base64 — no `data:` prefix. */
  base64: string
  mimeType: string
}

export interface ToolResult {
  /** Text injected back into the model's context as the tool-role reply. */
  content: string
  isError: boolean
  /**
   * Optional image blocks. The MCP server sends them as image content; the http-agentic loop
   * forwards them only to vision models (`visionInput`). Other models see `content` alone, so a
   * tool attaching one must keep `content` self-sufficient.
   */
  images?: ToolResultImage[]
}
