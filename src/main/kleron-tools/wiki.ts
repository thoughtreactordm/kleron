import { z } from 'zod'
import { broadcast } from '../services/windowBroadcast'
import {
  slog,
  textResult,
  errMessage,
  declined,
  gateOr,
  defineTool,
  wikiFor,
  isHubVaultCtx
} from './core'
import { hubVaultService } from '../services/HubVaultService'
import { gateWiki } from './gate'

const KLERON_OPEN_DOC_CHANNEL = 'kleron:open-doc'

export const wikiList = defineTool({
  name: 'kleron_wiki_list',
  description:
    'List all wiki documents in the `.kleron/wiki/` vault (or the global Hub vault in Hub chats when `space` is omitted). Returns an empty array when no vault exists yet.',
  inputSchema: {},
  hubScope: 'read-or-hub',
  gate: gateWiki,
  async handler(_args, ctx) {
    try {
      return textResult(JSON.stringify(await wikiFor(ctx).list()))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const wikiRead = defineTool({
  name: 'kleron_wiki_read',
  description:
    'Read a single wiki document by its vault-relative name (without the `.md` extension). In Hub chats, defaults to the global Hub vault when `space` is omitted. Returns null when not found.',
  inputSchema: {
    name: z.string().describe('Vault-relative document name, e.g. "architecture" or "notes/setup"')
  },
  hubScope: 'read-or-hub',
  gate: gateWiki,
  async handler({ name }, ctx) {
    try {
      return textResult(JSON.stringify(await wikiFor(ctx).read(name)))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const wikiSearch = defineTool({
  name: 'kleron_wiki_search',
  description:
    'Search wiki documents and board cards by title and content. In Hub chats, defaults to the global Hub vault when `space` is omitted. Returns scored results.',
  inputSchema: {
    query: z.string().describe('Search query')
  },
  hubScope: 'read-or-hub',
  gate: gateWiki,
  async handler({ query }, ctx) {
    try {
      return textResult(JSON.stringify(await wikiFor(ctx).search(query)))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const wikiCreate = defineTool({
  name: 'kleron_wiki_create',
  description:
    'Create a new wiki document in the vault (or the global Hub vault in Hub chats when `space` is omitted). The vault is created lazily on first write. Requires user approval.',
  inputSchema: {
    title: z.string().describe('Document title (required)'),
    name: z
      .string()
      .optional()
      .describe('Explicit vault-relative name/slug. Derived from title when omitted.'),
    body: z.string().optional().describe('Initial markdown body')
  },
  hubScope: 'write-or-hub',
  gate: gateWiki,
  async handler({ title, name, body }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_wiki_create',
      { title, name },
      `Agent wants to create wiki doc: "${title}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('create the wiki doc', gate.message)
    try {
      const doc = await wikiFor(ctx).create({ title, name, body })
      if (isHubVaultCtx(ctx)) hubVaultService.notifyChanged()
      return textResult(JSON.stringify(doc))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const wikiUpdate = defineTool({
  name: 'kleron_wiki_update',
  description:
    'Update the title or body of an existing wiki document (in the space vault, or the global Hub vault in Hub chats when `space` is omitted). The filename is immutable so wikilinks stay valid. Requires user approval.',
  inputSchema: {
    name: z.string().describe('Vault-relative document name (immutable identifier)'),
    title: z.string().optional().describe('New document title'),
    body: z.string().optional().describe('Replacement markdown body')
  },
  hubScope: 'write-or-hub',
  gate: gateWiki,
  async handler({ name, title, body }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_wiki_update',
      { name },
      `Agent wants to update wiki doc: "${name}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('update the wiki doc', gate.message)
    try {
      const doc = await wikiFor(ctx).update(name, { title, body })
      if (isHubVaultCtx(ctx)) hubVaultService.notifyChanged()
      return textResult(JSON.stringify(doc))
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const openDoc = defineTool({
  name: 'kleron_open_doc',
  description:
    'Focus the Wiki panel and open a document in the UI. Falls back to a plain file-open until the Wiki panel ships. Requires user approval.',
  inputSchema: {
    path: z.string().describe('Vault-relative document name to open in the UI')
  },
  hubScope: 'refuse',
  gate: gateWiki,
  async handler({ path: docPath }, ctx) {
    const gate = await gateOr(
      ctx,
      'kleron_open_doc',
      { path: docPath },
      `Agent wants to open wiki doc: "${docPath}"`
    )
    if ('error' in gate) return gate.error
    if (!gate.allowed) return declined('open the wiki doc', gate.message)

    broadcast(KLERON_OPEN_DOC_CHANNEL, { path: docPath })
    slog('open-doc-broadcast', { conversationId: ctx.conversationId, path: docPath })
    return textResult(
      JSON.stringify({ path: docPath, channel: KLERON_OPEN_DOC_CHANNEL, openRequested: true })
    )
  }
})
