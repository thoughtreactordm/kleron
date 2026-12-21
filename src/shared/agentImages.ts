import { getOpenAIModelCapability } from './modelCapabilities'

// The one switch for interactive Codex chat, shared by main and renderer (WS61-10).
// Rollback: return 'exec' to go back to `codex exec resume` (spec-codex-app-server).
export function codexTransport(): 'exec' | 'app-server' {
  return 'app-server'
}

export function codexNativeImages(model?: string, transport = codexTransport()): boolean {
  return transport === 'app-server' && !!getOpenAIModelCapability(model)?.supportsVisionInput
}

// Claude wire shape, also used to carry inline bytes across the preload bridge.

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

export function inlineImageBlocks(uris: unknown[]): AgentImageBlock[] {
  return uris.map((uri) => {
    const block = dataUriToImageBlock(uri)
    if (!block) throw new Error('Image data is missing. Remove the image and pin it again.')
    return block
  })
}
