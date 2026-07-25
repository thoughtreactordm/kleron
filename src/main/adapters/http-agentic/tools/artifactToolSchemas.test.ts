import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { ARTIFACT_TYPES, type ArtifactIngestInput } from '../../../../shared/artifacts'
import type { MarkerPayloadMap } from '../../../../shared/adapters/markerGrammar'
import { CREATE_ARTIFACT_DESCRIPTION, createArtifactShape } from './artifactToolSchemas'
import { CURATED_KLERON_TOOL_NAMES } from './curatedKleronToolNames'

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
