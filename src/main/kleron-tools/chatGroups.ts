// Auto-allowed self-grouping MCP tools (WS57-3, spec-agents-panel-3 §4 & AP5).
// All three omit `gateOr` so a chat can inspect groups, create a group, and
// assign or ungroup its own `conversationId` without prompting.

import { z } from 'zod'
import {
  countGroupConversations,
  createGroup,
  findGroupByName,
  getConversation,
  getGroup,
  listGroups,
  setConversationGroup
} from '../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY } from '../services/chatDbRouting'
import { broadcast } from '../services/windowBroadcast'
import { defineTool, errMessage, textResult, toolRoot, type KleronToolContext } from './core'
import { gateAlways } from './gate'

/** Resolve the chat.db key for the calling chat: Hub's db when `ctx.hub`, else its space's PM root. */
export function chatGroupDbKey(ctx: KleronToolContext): string | null {
  if (ctx.hub) return SCRATCH_PROJECT_KEY
  return toolRoot(ctx)
}

export const chatGroupList = defineTool({
  name: 'kleron_chat_group_list',
  description:
    'List chat groups in the current space (or Hub for Hub chats) along with each group’s chat ' +
    'count and the calling conversation’s `currentGroupId`.',
  inputSchema: {},
  gate: gateAlways,
  async handler(_args, ctx) {
    const dbKey = chatGroupDbKey(ctx)
    if (!dbKey) return textResult('No project is open — chat groups are unavailable.', true)

    try {
      const groups = listGroups(dbKey)
      const counts = countGroupConversations(dbKey)
      const conv = ctx.conversationId ? getConversation(dbKey, ctx.conversationId) : null
      const currentGroupId = conv?.groupId ?? null

      return textResult(
        JSON.stringify({
          groups: groups.map((g) => ({
            id: g.id,
            name: g.name,
            iconKind: g.iconKind,
            iconValue: g.iconValue,
            chatCount: counts[g.id] ?? 0
          })),
          currentGroupId
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const chatGroupCreate = defineTool({
  name: 'kleron_chat_group_create',
  description:
    'Create a chat group in the current space (or Hub for Hub chats). If a group with the same ' +
    'name already exists (case-insensitive), reuses it instead of creating a duplicate. Pass ' +
    '`assignSelf: true` to immediately assign this conversation to the group.',
  inputSchema: {
    name: z.string().min(1).describe('Display name for the chat group'),
    iconKind: z
      .enum(['tabler', 'emoji'])
      .optional()
      .describe("Icon kind: 'tabler' (default) or 'emoji'"),
    iconValue: z
      .string()
      .optional()
      .describe("Tabler icon name (e.g. 'i-tabler-folder') or emoji glyph"),
    assignSelf: z
      .boolean()
      .optional()
      .describe('When true, immediately assign the calling conversation to this group')
  },
  gate: gateAlways,
  async handler({ name, iconKind, iconValue, assignSelf }, ctx) {
    const dbKey = chatGroupDbKey(ctx)
    if (!dbKey) return textResult('No project is open — chat groups are unavailable.', true)

    const trimmed = name.trim()
    if (!trimmed) return textResult('Chat group name cannot be empty.', true)

    if (assignSelf && !ctx.conversationId) {
      return textResult('Cannot assign self: no conversationId in tool context.', true)
    }

    try {
      const existing = findGroupByName(dbKey, trimmed)
      const reused = existing !== null
      const group = existing ?? createGroup(dbKey, { name: trimmed, iconKind, iconValue })

      if (assignSelf) {
        setConversationGroup(dbKey, ctx.conversationId, group.id)
      }

      if (!reused || assignSelf) {
        broadcast('chat:groups-changed')
      }

      return textResult(
        JSON.stringify({
          group: {
            id: group.id,
            name: group.name,
            iconKind: group.iconKind,
            iconValue: group.iconValue
          },
          reused,
          assignedSelf: Boolean(assignSelf)
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})

export const chatGroupAssign = defineTool({
  name: 'kleron_chat_group_assign',
  description:
    'Assign the calling conversation to a chat group, or pass `groupId: null` to ungroup it. ' +
    'Strictly scoped to the calling conversation — cannot move other chats.',
  inputSchema: {
    groupId: z
      .string()
      .nullable()
      .describe('Target chat group id, or null to remove this conversation from its group')
  },
  gate: gateAlways,
  async handler({ groupId }, ctx) {
    const dbKey = chatGroupDbKey(ctx)
    if (!dbKey) return textResult('No project is open — chat groups are unavailable.', true)
    if (!ctx.conversationId) {
      return textResult('Cannot assign chat group: no conversationId in tool context.', true)
    }

    try {
      if (groupId !== null) {
        const group = getGroup(dbKey, groupId)
        if (!group) return textResult(`Chat group "${groupId}" not found.`, true)
      }

      setConversationGroup(dbKey, ctx.conversationId, groupId)
      broadcast('chat:groups-changed')

      return textResult(
        JSON.stringify({
          ok: true,
          conversationId: ctx.conversationId,
          groupId
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
