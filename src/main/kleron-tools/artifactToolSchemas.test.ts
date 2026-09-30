import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ARTIFACT_TYPES, type ArtifactIngestInput } from '../../shared/artifacts'
import type { MarkerPayloadMap } from '../../shared/adapters/markerGrammar'
import {
  CREATE_ARTIFACT_DESCRIPTION,
  createArtifactShape,
  SCREENSHOT_ARTIFACT_DESCRIPTION,
  screenshotArtifactShape
} from './artifactToolSchemas'
import { CURATED_KLERON_TOOL_NAMES } from '../adapters/http-agentic/tools/curatedKleronToolNames'
import { MARKER_VERB_TO_TOOL } from '../adapters/http-agentic/tools/markerVerbTools'

const schema = z.object(createArtifactShape)

describe('createArtifactShape', () => {
  it('accepts a minimal new-artifact call', () => {
    const parsed = schema.parse({ type: 'html', title: 'Dashboard', path: 'out/dash.html' })
    expect(parsed).toEqual({ type: 'html', title: 'Dashboard', path: 'out/dash.html' })
  })

  it('accepts an id to append a version, plus a network allowlist', () => {
    const parsed = schema.parse({
      id: '01k9wq-dashboard',
      type: 'html',
      title: 'Dashboard',
      path: '/tmp/dash.html',
      network: ['https://cdn.example.com']
    })
    expect(parsed.id).toBe('01k9wq-dashboard')
    expect(parsed.network).toEqual(['https://cdn.example.com'])
  })

  it('accepts every artifact type', () => {
    for (const type of ARTIFACT_TYPES) {
      expect(schema.parse({ type, title: 't', path: 'p' }).type).toBe(type)
    }
  })

  it('rejects an unknown type', () => {
    expect(() => schema.parse({ type: 'react', title: 't', path: 'p' })).toThrow()
  })

  it('requires type, title and path', () => {
    expect(() => schema.parse({ title: 't', path: 'p' })).toThrow()
    expect(() => schema.parse({ type: 'html', path: 'p' })).toThrow()
    expect(() => schema.parse({ type: 'html', title: 't' })).toThrow()
  })

  // The store's ingest input, the tool schema and the marker payload are three
  // spellings of one contract. These assignments are the lockstep check — they
  // fail at `npm run typecheck` the moment any of the three drifts.
  it('round-trips tool args → ingest input → marker payload', () => {
    const parsed = schema.parse({ type: 'svg', title: 'Logo', path: 'logo.svg' })
    const ingest: ArtifactIngestInput = parsed
    const payload: MarkerPayloadMap['create_artifact'] = ingest
    const back: ArtifactIngestInput = payload
    expect(back).toEqual(parsed)
  })

  it('tells the model to write the file first and pass only the path', () => {
    expect(CREATE_ARTIFACT_DESCRIPTION).toContain('write_file')
    expect(CREATE_ARTIFACT_DESCRIPTION).toMatch(/do not paste/i)
  })

  it('is exposed to the in-process http-agentic loop', () => {
    expect(CURATED_KLERON_TOOL_NAMES.has('kleron_create_artifact')).toBe(true)
  })
})

const screenshotSchema = z.object(screenshotArtifactShape)

describe('screenshotArtifactShape', () => {
  it('takes an id alone and defaults to the latest version', () => {
    expect(screenshotSchema.parse({ id: '01k9wq-dashboard' })).toEqual({ id: '01k9wq-dashboard' })
  })

  it('accepts an explicit version', () => {
    expect(screenshotSchema.parse({ id: 'a', version: 2 }).version).toBe(2)
  })

  it('requires an id', () => {
    expect(() => screenshotSchema.parse({})).toThrow()
  })

  // Versions are 1-based integers on disk (`ArtifactVersion.version`), so a
  // fractional or zero version can only ever be a model mistake — reject it at
  // the schema rather than resolving it to null three layers down.
  it('rejects a non-positive or fractional version', () => {
    expect(() => screenshotSchema.parse({ id: 'a', version: 0 })).toThrow()
    expect(() => screenshotSchema.parse({ id: 'a', version: -1 })).toThrow()
    expect(() => screenshotSchema.parse({ id: 'a', version: 1.5 })).toThrow()
  })

  it('round-trips tool args → marker payload', () => {
    const parsed = screenshotSchema.parse({ id: 'a', version: 3 })
    const payload: MarkerPayloadMap['screenshot_artifact'] = parsed
    expect(payload).toEqual(parsed)
  })

  // The html-only limit is the single most likely misuse (an agent screenshots
  // the mermaid diagram it just published), so it has to be in the description
  // the model reads, not only in the runtime refusal.
  it('states the html-only limit and points at the fix-and-republish loop', () => {
    expect(SCREENSHOT_ARTIFACT_DESCRIPTION).toMatch(/only works for "html"/i)
    expect(SCREENSHOT_ARTIFACT_DESCRIPTION).toContain('kleron_create_artifact')
    expect(SCREENSHOT_ARTIFACT_DESCRIPTION).toMatch(/console/i)
  })

  it('is reachable from both the tool loop and the marker fallback', () => {
    expect(CURATED_KLERON_TOOL_NAMES.has('kleron_screenshot_artifact')).toBe(true)
    expect(MARKER_VERB_TO_TOOL.screenshot_artifact).toBe('kleron_screenshot_artifact')
  })
})
