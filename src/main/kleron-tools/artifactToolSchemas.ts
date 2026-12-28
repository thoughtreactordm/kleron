// Kept out of `artifacts.ts` to stay importable without Electron. It mirrors `ArtifactIngestInput`
// in `src/shared/artifacts.ts`, and the `create_artifact` marker payload mirrors it in turn; the
// MCP tool schema, http-agentic catalog and marker grammar all read this one shape.

import { z } from 'zod'
import { ARTIFACT_TYPES } from '../../shared/artifacts'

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
 * Shared with the marker-grammar prompt, so a tool-less model gets the same contract. The two
 * steps (write the file, then publish its path) are the point: inline content was rejected because
 * a full HTML document JSON-escaped onto one line is where small local models fall apart.
 */
export const CREATE_ARTIFACT_DESCRIPTION =
  'Publish a self-contained document you have already written to disk as a Kleron artifact, ' +
  'and open it in a panel beside the chat. Two steps, in order: (1) write the complete ' +
  'document with write_file — a standalone HTML page, SVG, Markdown doc, or Mermaid diagram; ' +
  "(2) call this tool with that file's path. Do NOT paste the document into this call — only " +
  'the path. Pass an existing "id" to publish a revision: it is appended as the next version ' +
  'and the earlier ones are kept. Returns the artifact id and version number. Requires user approval.'

export const screenshotArtifactShape = {
  id: z.string().describe('Artifact id returned by kleron_create_artifact'),
  version: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Version number to render. Omit for the latest version.')
}

/**
 * Shared with the marker-grammar prompt. The "html only" limit is stated up front, not left to a
 * runtime refusal: an SVG or Markdown artifact never mounts a web view, so screenshotting one
 * means the tool was misunderstood.
 */
export const SCREENSHOT_ARTIFACT_DESCRIPTION =
  'Look at an "html" artifact you published and read back everything its page logged. Returns a ' +
  "screenshot of the rendered page plus the artifact's console output — errors, warnings and " +
  'uncaught exceptions included. Use this to check your own work: screenshot the artifact, and if ' +
  'the layout is wrong or the console shows an error, fix the source and publish a new version ' +
  'with kleron_create_artifact (passing the same "id"). Only works for "html" artifacts — svg, ' +
  'markdown and mermaid do not render in a web view. No user approval needed.'
