// familiarLibrary.ts — Hybrid Familiar Library MCP tools
// (spec-familiar-polish-2 §6.3, FP4):
//   - kleron_familiar_library_list
//   - kleron_familiar_library_save
//   - kleron_familiar_library_claim
//   - kleron_familiar_library_remove
//
// Electron-free: `squadMain.ts` wires the backend while the squad runs.

import { z } from 'zod'
import { ARTIFACT_TYPES, artifactUrl } from '../../shared/artifacts'
import { FAMILIAR_LIBRARY_KINDS, FAMILIAR_LIBRARY_SCOPES } from '../../shared/familiar/library'
import type { FamiliarId } from '../../shared/familiar/squad'
import type { FamiliarLibraryService } from '../familiar/squad/FamiliarLibraryService'
import { declined, defineTool, errMessage, gateOr, textResult } from './core'
import { gateSquadLibrary } from './gate'

export interface FamiliarLibraryCaller {
  familiarId: FamiliarId
  /** Non-null when called from a space job; null for a Hub thread or Hub job. */
  spaceId: string | null
}

export interface FamiliarLibraryBackend {
  resolveCaller(ctx: { cwd?: string; conversationId?: string }): FamiliarLibraryCaller | null
  resolveSpace(space: string): { id: string } | { error: string }
  library: FamiliarLibraryService
}

let backend: FamiliarLibraryBackend | null = null

export function setFamiliarLibraryBackend(next: FamiliarLibraryBackend | null): void {
  backend = next
}

function callerOf(ctx: {
  cwd?: string
  conversationId?: string
}): { caller: FamiliarLibraryCaller; backend: FamiliarLibraryBackend } | { error: string } {
  if (!backend) {
    return { error: 'The squad is off, so your Familiar Library is unavailable right now.' }
  }
  const caller = backend.resolveCaller(ctx)
  if (!caller) {
    return {
      error: 'This chat is not a Familiar job or thread, so it has no Familiar Library.'
    }
  }
  return { caller, backend }
}

function resolveSpaceId(
  be: FamiliarLibraryBackend,
  caller: FamiliarLibraryCaller,
  space?: string
): { spaceId: string } | { error: string } {
  if (space?.trim()) {
    const resolved = be.resolveSpace(space.trim())
    if ('error' in resolved) return { error: resolved.error }
    return { spaceId: resolved.id }
  }
  if (caller.spaceId) return { spaceId: caller.spaceId }
  return {
    error:
      'Pass `space` (the space name or id) when targeting a space-scoped library item from your thread or a Hub job.'
  }
}

export const familiarLibraryList = defineTool({
  name: 'kleron_familiar_library_list',
  description:
    'List wiki docs and artifacts in your managed Familiar Library (both space-managed items ' +
    'and your personal cross-space library). Check this before creating a new doc so you can ' +
    'update an existing one in place by passing its `refKey` to `kleron_familiar_library_save`.',
  inputSchema: {
    scope: z
      .enum(FAMILIAR_LIBRARY_SCOPES)
      .optional()
      .describe('Filter by scope: "space" (repo-tracked) or "personal" (cross-space)'),
    kind: z
      .enum(FAMILIAR_LIBRARY_KINDS)
      .optional()
      .describe('Filter by kind: "wiki" or "artifact"'),
    query: z
      .string()
      .optional()
      .describe('Optional case-insensitive search across title, summary, refKey, and tags'),
    space: z
      .string()
      .optional()
      .describe('Optional space name or id filter (for space-scoped items)')
  },
  gate: gateSquadLibrary,
  async handler(args, ctx) {
    const resolved = callerOf(ctx)
    if ('error' in resolved) return textResult(resolved.error, true)
    const { caller, backend: be } = resolved

    let spaceId: string | undefined
    if (args.space?.trim()) {
      const sp = be.resolveSpace(args.space.trim())
      if ('error' in sp) return textResult(sp.error, true)
      spaceId = sp.id
    }

    try {
      const items = await be.library.list({
        familiarId: caller.familiarId,
        ...(args.scope ? { scope: args.scope } : {}),
        ...(spaceId !== undefined ? { spaceId } : {}),
        ...(args.kind ? { kind: args.kind } : {}),
        ...(args.query ? { query: args.query } : {})
      })
      return textResult(JSON.stringify(items))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const familiarLibrarySave = defineTool({
  name: 'kleron_familiar_library_save',
  description:
    'Create a wiki doc or artifact in your Familiar Library, or update an existing one in place ' +
    'when `refKey` matches an item you manage. Personal items are saved under your cross-space ' +
    'library and are auto-allowed; space items live in `.kleron/wiki/` or `.kleron/artifacts/` ' +
    'and inherit space write approval. Returns the canonical `id` and `refKey`.',
  inputSchema: {
    scope: z
      .enum(FAMILIAR_LIBRARY_SCOPES)
      .describe('"personal" (your cross-space library) or "space" (tracked in a space repo)'),
    kind: z.enum(FAMILIAR_LIBRARY_KINDS).describe('"wiki" or "artifact"'),
    refKey: z
      .string()
      .optional()
      .describe(
        'Existing wiki slug or artifact id to update in place (or explicit slug for a new wiki)'
      ),
    title: z.string().describe('Document or artifact title'),
    body: z
      .string()
      .describe('Full markdown body (wiki) or artifact content (HTML/SVG/MD/Mermaid)'),
    artifactType: z
      .enum(ARTIFACT_TYPES)
      .optional()
      .describe('Artifact type when kind is "artifact" (defaults to "markdown" on create)'),
    summary: z.string().optional().describe('Short one-line summary for Library browse cards'),
    tags: z.array(z.string()).optional().describe('Optional tags for filtering'),
    space: z
      .string()
      .optional()
      .describe(
        'Space name or id when `scope` is "space" from your thread or a Hub job (space jobs default to their own space)'
      )
  },
  gate: gateSquadLibrary,
  async handler(args, ctx) {
    const resolved = callerOf(ctx)
    if ('error' in resolved) return textResult(resolved.error, true)
    const { caller, backend: be } = resolved

    let spaceId: string | null = null
    if (args.scope === 'space') {
      const sp = resolveSpaceId(be, caller, args.space)
      if ('error' in sp) return textResult(sp.error, true)
      spaceId = sp.spaceId

      const verb = args.refKey ? 'update' : 'save'
      const gate = await gateOr(
        ctx,
        'kleron_familiar_library_save',
        {
          scope: args.scope,
          kind: args.kind,
          refKey: args.refKey,
          title: args.title,
          spaceId
        },
        `Familiar ${caller.familiarId} wants to ${verb} space ${args.kind}: "${args.title}"`
      )
      if ('error' in gate) return gate.error
      if (!gate.allowed) return declined(`save the space ${args.kind}`, gate.message)
    }

    try {
      const saved = await be.library.save({
        familiarId: caller.familiarId,
        scope: args.scope,
        spaceId,
        kind: args.kind,
        ...(args.refKey !== undefined ? { refKey: args.refKey } : {}),
        title: args.title,
        body: args.body,
        ...(args.artifactType ? { artifactType: args.artifactType } : {}),
        ...(args.summary !== undefined ? { summary: args.summary } : {}),
        ...(args.tags ? { tags: args.tags } : {})
      })
      return textResult(
        JSON.stringify({
          id: saved.item.id,
          refKey: saved.item.refKey,
          scope: saved.item.scope,
          spaceId: saved.item.spaceId,
          kind: saved.item.kind,
          title: saved.item.title,
          created: saved.created,
          updatedAt: saved.item.updatedAt,
          ...(saved.version !== undefined ? { version: saved.version } : {}),
          ...(saved.item.kind === 'artifact'
            ? { artifactUrl: artifactUrl(saved.item.refKey, 'latest') }
            : {})
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const familiarLibraryClaim = defineTool({
  name: 'kleron_familiar_library_claim',
  description:
    'Register an existing space wiki doc or artifact into your managed Familiar Library and ' +
    'tag its `managedBy` metadata so future sessions track and update it in place.',
  inputSchema: {
    scope: z.enum(['space']).describe('Must be "space"'),
    kind: z.enum(FAMILIAR_LIBRARY_KINDS).describe('"wiki" or "artifact"'),
    refKey: z.string().describe('Existing space wiki slug or artifact id'),
    summary: z.string().optional().describe('Short one-line summary'),
    tags: z.array(z.string()).optional().describe('Optional tags for filtering'),
    space: z
      .string()
      .optional()
      .describe(
        'Space name or id when called from your thread or a Hub job (space jobs default to their own space)'
      )
  },
  gate: gateSquadLibrary,
  async handler(args, ctx) {
    const resolved = callerOf(ctx)
    if ('error' in resolved) return textResult(resolved.error, true)
    const { caller, backend: be } = resolved

    const sp = resolveSpaceId(be, caller, args.space)
    if ('error' in sp) return textResult(sp.error, true)

    const gate = await gateOr(
      ctx,
      'kleron_familiar_library_claim',
      { scope: 'space', kind: args.kind, refKey: args.refKey, spaceId: sp.spaceId },
      `Familiar ${caller.familiarId} wants to claim space ${args.kind}: "${args.refKey}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined(`claim the space ${args.kind}`, gate.message)

    try {
      const item = await be.library.claim({
        familiarId: caller.familiarId,
        scope: 'space',
        spaceId: sp.spaceId,
        kind: args.kind,
        refKey: args.refKey,
        ...(args.summary !== undefined ? { summary: args.summary } : {}),
        ...(args.tags ? { tags: args.tags } : {})
      })
      return textResult(JSON.stringify(item))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const familiarLibraryRemove = defineTool({
  name: 'kleron_familiar_library_remove',
  description:
    'Unregister an item from your Familiar Library. Optionally deletes the backing file when ' +
    '`scope` is "personal" and `deleteFile` is true. Never deletes repo files for space items.',
  inputSchema: {
    id: z.string().describe('Library item id to remove'),
    deleteFile: z
      .boolean()
      .optional()
      .describe('When true and the item is personal, also delete its backing file on disk')
  },
  gate: gateSquadLibrary,
  async handler(args, ctx) {
    const resolved = callerOf(ctx)
    if ('error' in resolved) return textResult(resolved.error, true)
    const { caller, backend: be } = resolved

    const existing = be.library.get(args.id)
    if (!existing) {
      return textResult(`Library item "${args.id}" was not found.`, true)
    }
    if (existing.familiarId !== caller.familiarId) {
      return textResult(`Library item "${args.id}" does not belong to your library.`, true)
    }

    try {
      const out = await be.library.remove({
        id: args.id,
        deleteFile: Boolean(args.deleteFile)
      })
      return textResult(
        JSON.stringify({
          id: args.id,
          removed: out.removed,
          deletedFile: out.deletedFile,
          ...(args.deleteFile && existing.scope === 'space'
            ? {
                note: 'Unregistered from library; space files in the repository are never deleted without explicit user approval.'
              }
            : {})
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
