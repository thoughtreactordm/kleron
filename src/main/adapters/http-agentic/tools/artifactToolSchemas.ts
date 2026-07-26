// =============================================================================
// Zod schema for the kleron_create_artifact tool (WS14-2).
// =============================================================================
// Kept out of `kleronTools.ts` so it stays importable without the Electron
// runtime — the same split `ouroToolSchemas.ts` uses. Mirrors
// `ArtifactIngestInput` in `src/shared/artifacts.ts`, and is the schema the
// `create_artifact` marker verb's payload mirrors in turn: MCP tool schema,
// http-agentic catalog and marker grammar all read from this one shape.
// =============================================================================

import { z } from 'zod'
import { ARTIFACT_TYPES } from '../../../../shared/artifacts'

export const createArtifactShape = {
  id: z
    .string()
    .optional()
    .describe('Existing artifact id to append a new version to. Omit to create a new artifact.'),
  type: z
    .enum(ARTIFACT_TYPES)
    .describe(
      'Artifact kind: "html" (standalone page), "svg", "markdown", or "mermaid" (diagram source). ' +
        'There is no "react" kind — for a React app, write a standalone "html" page that loads ' +
        'React from a CDN.'
    ),
  title: z.string().describe('Human-readable title shown in the panel and in chat'),
  path: z
    .string()
    .describe('Path to the file you already wrote — absolute, or relative to the project root'),
  network: z
    .array(z.string())
    .optional()
    .describe(
      'Extra origins this artifact may load from, e.g. ["https://cdn.example.com"]. Only meaningful for "html".'
    )
}

/**
 * The tool's description, shared with the marker-grammar prompt so a tool-less
 * model is taught the same contract a tool-calling one reads.
 *
 * The two-step (write the file, then publish the path) is the whole point:
 * inline content was rejected because a full HTML document JSON-escaped onto
 * one line is exactly where small local models fall apart.
 */
export const CREATE_ARTIFACT_DESCRIPTION =
  'Publish a self-contained document you have already written to disk as a Kleron artifact, ' +
  'and open it in a panel beside the chat. Two steps, in order: (1) write the complete ' +
  'document with write_file — a standalone HTML page, SVG, Markdown doc, or Mermaid diagram; ' +
  "(2) call this tool with that file's path. Do NOT paste the document into this call — only " +
  'the path. Pass an existing "id" to publish a revision: it is appended as the next version ' +
  'and the earlier ones are kept. Returns the artifact id and version number. Requires user approval.'
