// familiar/policy/connectors.ts — claude.ai connector tools by exact name
// (spec-familiar §14.2). Connectors add tools without notice, so anything not
// listed here falls through to the read-verb rule (§6) and else `unknown`
// (`ask`), including Gmail's mailbox upkeep tools, which §14.2 leaves without
// a class for now. A project access's MCP trust list never reaches them.

import type { ActionClass } from './types'

type ConnectorTable = Readonly<Record<string, Readonly<Partial<Record<ActionClass, string[]>>>>>

/** Keyed by server (see `connectorServerKey`), then class, then bare tool names. */
const CONNECTOR_TOOLS: ConnectorTable = {
  gmail: {
    read: [
      'get_message',
      'get_thread',
      'get_draft',
      'list_drafts',
      'list_labels',
      'search_threads'
    ],
    draft: ['create_draft', 'update_draft', 'delete_draft'],
    send: ['send_message', 'reply', 'forward']
  },
  googlecalendar: {
    read: ['get_event', 'list_calendars', 'list_events', 'search_events', 'suggest_time'],
    send: ['create_event', 'update_event', 'delete_event', 'respond_to_event']
  },
  googledrive: {
    read: [
      'download_file_content',
      'get_file_metadata',
      'get_file_permissions',
      'list_recent_files',
      'read_file_content',
      'search_files'
    ],
    send: ['share_file', 'create_file', 'update_file', 'copy_file', 'trash_file']
  },
  notion: {
    read: [
      'notion-fetch',
      'notion-search',
      'notion-memory-search',
      'notion-search-agents',
      'notion-search-sessions',
      'notion-read-session-event',
      'notion-wait-session',
      'notion-download-attachment',
      'notion-download-skill',
      'notion-check-mcp-next-steps',
      'notion-show-advanced-analysis-next-steps'
    ],
    send: [
      // comments and calendar
      'notion-create-comment',
      'notion-update-comment',
      'notion-delete-comment',
      'notion-set-comment-reaction',
      'notion-set-discussion-resolved',
      'notion-calendar-create-events',
      'notion-calendar-update-events',
      'notion-calendar-cancel-events',
      // agent sessions
      'notion-spawn-session',
      'notion-send-message-to-session',
      'notion-stop-session',
      // pages and databases (§6: "write to Notion")
      'notion-create-pages',
      'notion-update-page',
      'notion-move-pages',
      'notion-duplicate-page',
      'notion-delete-pages',
      'notion-restore-pages',
      'notion-create-database',
      'notion-update-data-source',
      'notion-delete-databases',
      'notion-create-view',
      'notion-update-view',
      // files, folders and skills
      'notion-create-folder',
      'notion-update-folder',
      'notion-create-attachment',
      'notion-create-file-upload',
      'notion-upload-skill',
      'notion-convert-page-to-skill',
      'notion-update-enabled-skills'
    ]
  },
  claudedocs: {
    read: ['read', 'query', 'export', 'guide'],
    send: ['create', 'update', 'batch', 'delete']
  }
}

/** Notion read families §14.2 lists by prefix ("every `notion-get-*`, ..."). */
const NOTION_READ_PREFIXES = [
  'notion-get-',
  'notion-list-',
  'notion-query-',
  'notion-calendar-list-'
]

const CLAUDE_AI_TOOL = /^mcp__claude_ai_(.+?)__(.+)$/

/**
 * `Google_Calendar` (tool-name form) and `claude.ai Google Calendar` (the hook's
 * `mcp_server.name`) both become `googlecalendar`.
 */
function connectorServerKey(server: string): string {
  return server
    .replace(/^claude[._ ]ai[_ ]?/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

/** The connector a call targets, or undefined when it is not a claude.ai connector. */
export function connectorOf(
  tool: string,
  mcp?: { server: string; tool: string }
): { server: string; tool: string } | undefined {
  const named = CLAUDE_AI_TOOL.exec(tool)
  if (named) return { server: connectorServerKey(named[1]), tool: named[2] }
  if (mcp && /^claude[._ ]ai\b/i.test(mcp.server)) {
    return { server: connectorServerKey(mcp.server), tool: mcp.tool }
  }
  return undefined
}

/** A connector tool's class, or `unknown` when §14.2 does not name it. */
export function classifyConnector(server: string, tool: string): ActionClass {
  const table = CONNECTOR_TOOLS[server]
  if (!table) return 'unknown'
  for (const [cls, names] of Object.entries(table) as [ActionClass, string[]][]) {
    if (names.includes(tool)) return cls
  }
  if (server === 'notion' && NOTION_READ_PREFIXES.some((prefix) => tool.startsWith(prefix))) {
    return 'read'
  }
  return 'unknown'
}
