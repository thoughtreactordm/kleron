// =============================================================================
// Agent image content blocks — the Anthropic stream-json `image` block shape.
//
// Vision-capable Claude stream-json sessions accept image content inline on the
// user message (`content` becomes an array of blocks). Non-vision / non-Claude
// transports instead receive a temp-file path in the prompt text and Read it.
// This type is the wire shape for the native (inline) path.
// =============================================================================

export interface AgentImageBlock {
  type: 'image'
  source: {
    type: 'base64'
    /** e.g. "image/png", "image/jpeg" */
    media_type: string
    /** Raw base64 payload (no `data:` prefix). */
    data: string
  }
}

/**
 * Parse a `data:` image URI into an {@link AgentImageBlock}. Returns null when
 * the string is not a base64 image data URI.
 */
export function dataUriToImageBlock(dataUri: unknown): AgentImageBlock | null {
  if (typeof dataUri !== 'string') return null
  const match = dataUri.match(/^data:(image\/[\w.+-]+);base64,(.+)$/)
  if (!match) return null
  return {
    type: 'image',
    source: { type: 'base64', media_type: match[1], data: match[2] }
  }
}
