import type { EditorSuggestionMenuItem } from '@nuxt/ui'
import { PROSE_AI_ACTIONS } from '@shared/prose'
import { PROSE_AI_ICONS, PROSE_AI_LABELS } from '@renderer/utils/proseAi'

/** Handler kind for the AI slash items; the editor supplies it via `UEditor`'s `handlers`. */
export const PROSE_AI_HANDLER = 'proseAi'

/** Handler kind for the rich block slash items (WS27-17); see `ProsePanel`'s `handlers`. */
export const PROSE_RICH_BLOCK_HANDLER = 'proseRichBlock'

export type ProseRichBlock = 'table' | 'callout' | 'mathBlock' | 'mathInline' | 'mermaid'

const AI_DESCRIPTIONS = {
  rewrite: 'Reword this paragraph',
  expand: 'Add detail to this paragraph',
  summarize: 'Condense this paragraph',
  continue: 'Write what comes next'
} as const

export interface EmojiItem {
  name: string
  emoji: string
  shortcodes: string[]
  tags: string[]
  group: string
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function useEditorMenuItems() {
  const suggestionItems: EditorSuggestionMenuItem[][] = [
    [
      { type: 'label', label: 'Text' },
      {
        kind: 'paragraph',
        label: 'Paragraph',
        description: 'Plain text block',
        icon: 'i-lucide-text'
      },
      {
        kind: 'heading',
        level: 1,
        label: 'Heading 1',
        description: 'Top-level heading',
        icon: 'i-lucide-heading-1'
      },
      {
        kind: 'heading',
        level: 2,
        label: 'Heading 2',
        description: 'Section heading',
        icon: 'i-lucide-heading-2'
      },
      {
        kind: 'heading',
        level: 3,
        label: 'Heading 3',
        description: 'Sub-section heading',
        icon: 'i-lucide-heading-3'
      }
    ],
    [
      { type: 'label', label: 'Lists' },
      {
        kind: 'bulletList',
        label: 'Bullet List',
        description: 'Unordered list',
        icon: 'i-lucide-list'
      },
      {
        kind: 'orderedList',
        label: 'Numbered List',
        description: 'Ordered list',
        icon: 'i-lucide-list-ordered'
      },
      {
        kind: 'taskList',
        label: 'Task List',
        description: 'Checkboxes',
        icon: 'i-lucide-list-checks'
      }
    ],
    [
      { type: 'label', label: 'Blocks' },
      {
        kind: 'blockquote',
        label: 'Blockquote',
        description: 'Quoted text',
        icon: 'i-lucide-text-quote'
      },
      {
        kind: 'codeBlock',
        label: 'Code Block',
        description: 'Fenced code',
        icon: 'i-lucide-square-code'
      },
      {
        kind: 'horizontalRule',
        label: 'Divider',
        description: 'Horizontal rule',
        icon: 'i-lucide-minus'
      }
    ]
  ]

  // Kept apart from `suggestionItems`, which the block handle also offers as "Turn into".
  const richBlockItems: EditorSuggestionMenuItem[] = [
    { type: 'label', label: 'Rich blocks' },
    ...(
      [
        ['table', 'Table', 'Rows and columns', 'i-lucide-table'],
        ['callout', 'Callout', 'Note, tip or warning box', 'i-lucide-message-square-quote'],
        ['mathBlock', 'Math Block', 'Display equation ($$)', 'i-lucide-sigma'],
        ['mathInline', 'Inline Math', 'Equation in the text ($)', 'i-lucide-radical'],
        ['mermaid', 'Mermaid Diagram', 'Diagram from source', 'i-lucide-workflow']
      ] as const
    ).map(([block, label, description, icon]) => ({
      kind: PROSE_RICH_BLOCK_HANDLER,
      block,
      label,
      description,
      icon
    }))
  ]

  const emojiItems: EmojiItem[] = [
    // Status / review
    {
      name: 'check mark',
      emoji: '✅',
      shortcodes: ['check', 'done'],
      tags: ['ok', 'yes', 'complete'],
      group: 'Status'
    },
    {
      name: 'cross mark',
      emoji: '❌',
      shortcodes: ['x', 'cross', 'no'],
      tags: ['fail', 'wrong'],
      group: 'Status'
    },
    {
      name: 'warning',
      emoji: '⚠️',
      shortcodes: ['warning', 'warn'],
      tags: ['caution', 'alert'],
      group: 'Status'
    },
    {
      name: 'question',
      emoji: '❓',
      shortcodes: ['question', 'q'],
      tags: ['ask', 'unclear'],
      group: 'Status'
    },
    {
      name: 'information',
      emoji: 'ℹ️',
      shortcodes: ['info', 'i'],
      tags: ['note', 'help'],
      group: 'Status'
    },
    {
      name: 'stop sign',
      emoji: '🛑',
      shortcodes: ['stop', 'blocked'],
      tags: ['block', 'halt'],
      group: 'Status'
    },

    // Progress
    {
      name: 'rocket',
      emoji: '🚀',
      shortcodes: ['rocket', 'launch'],
      tags: ['fast', 'start'],
      group: 'Progress'
    },
    {
      name: 'construction',
      emoji: '🚧',
      shortcodes: ['wip', 'construction'],
      tags: ['progress', 'todo'],
      group: 'Progress'
    },
    {
      name: 'hourglass',
      emoji: '⏳',
      shortcodes: ['hourglass', 'wait'],
      tags: ['pending', 'time'],
      group: 'Progress'
    },
    {
      name: 'checkered flag',
      emoji: '🏁',
      shortcodes: ['done', 'finish'],
      tags: ['complete', 'end'],
      group: 'Progress'
    },

    // Ideas / notes
    {
      name: 'light bulb',
      emoji: '💡',
      shortcodes: ['idea', 'bulb'],
      tags: ['thought', 'tip'],
      group: 'Ideas'
    },
    {
      name: 'memo',
      emoji: '📝',
      shortcodes: ['memo', 'note'],
      tags: ['write', 'doc'],
      group: 'Ideas'
    },
    {
      name: 'bookmark',
      emoji: '🔖',
      shortcodes: ['bookmark'],
      tags: ['save', 'mark'],
      group: 'Ideas'
    },
    {
      name: 'magnifying glass',
      emoji: '🔍',
      shortcodes: ['search', 'find'],
      tags: ['look', 'investigate'],
      group: 'Ideas'
    },
    {
      name: 'pushpin',
      emoji: '📌',
      shortcodes: ['pin'],
      tags: ['important', 'mark'],
      group: 'Ideas'
    },

    // Tech
    { name: 'bug', emoji: '🐛', shortcodes: ['bug'], tags: ['issue', 'fix'], group: 'Tech' },
    {
      name: 'wrench',
      emoji: '🔧',
      shortcodes: ['fix', 'wrench'],
      tags: ['tool', 'config'],
      group: 'Tech'
    },
    {
      name: 'hammer',
      emoji: '🔨',
      shortcodes: ['build', 'hammer'],
      tags: ['make', 'construct'],
      group: 'Tech'
    },
    {
      name: 'computer',
      emoji: '💻',
      shortcodes: ['laptop', 'computer'],
      tags: ['code', 'dev'],
      group: 'Tech'
    },
    {
      name: 'package',
      emoji: '📦',
      shortcodes: ['package', 'box'],
      tags: ['module', 'bundle'],
      group: 'Tech'
    },
    {
      name: 'link',
      emoji: '🔗',
      shortcodes: ['link', 'chain'],
      tags: ['url', 'ref'],
      group: 'Tech'
    },
    {
      name: 'lock',
      emoji: '🔒',
      shortcodes: ['lock', 'secure'],
      tags: ['auth', 'security'],
      group: 'Tech'
    },

    // People / communication
    {
      name: 'person',
      emoji: '👤',
      shortcodes: ['user', 'person'],
      tags: ['account', 'profile'],
      group: 'People'
    },
    {
      name: 'speech bubble',
      emoji: '💬',
      shortcodes: ['chat', 'comment'],
      tags: ['talk', 'message'],
      group: 'People'
    },
    {
      name: 'handshake',
      emoji: '🤝',
      shortcodes: ['deal', 'agree'],
      tags: ['partnership', 'team'],
      group: 'People'
    },
    {
      name: 'raising hands',
      emoji: '🙌',
      shortcodes: ['celebrate', 'hooray'],
      tags: ['win', 'great'],
      group: 'People'
    },

    // Time / priority
    {
      name: 'fire',
      emoji: '🔥',
      shortcodes: ['fire', 'hot'],
      tags: ['urgent', 'high'],
      group: 'Priority'
    },
    {
      name: 'calendar',
      emoji: '📅',
      shortcodes: ['date', 'calendar'],
      tags: ['schedule', 'deadline'],
      group: 'Priority'
    },
    {
      name: 'clock',
      emoji: '🕐',
      shortcodes: ['clock', 'time'],
      tags: ['hour', 'schedule'],
      group: 'Priority'
    },
    {
      name: 'chart',
      emoji: '📈',
      shortcodes: ['chart', 'growth'],
      tags: ['metric', 'progress'],
      group: 'Priority'
    }
  ]

  // Inline AI actions (WS27-14): only editors that pass a `proseAi` handler add these.
  const aiItems: EditorSuggestionMenuItem[] = [
    { type: 'label', label: 'AI' },
    ...PROSE_AI_ACTIONS.map((action) => ({
      kind: PROSE_AI_HANDLER,
      action,
      label: PROSE_AI_LABELS[action],
      description: AI_DESCRIPTIONS[action],
      icon: PROSE_AI_ICONS[action]
    }))
  ]

  return { suggestionItems, richBlockItems, emojiItems, aiItems }
}
