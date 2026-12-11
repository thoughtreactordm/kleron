// One action set for the card's ⋯ menu, its right-click menu and the inspector's
// overflow. Grouped by what you're doing, with the long lists in submenus.
import type { ContextMenuItem } from '@nuxt/ui'
import { COLUMNS } from './fixtures'

export function cardMenu(bound: boolean): ContextMenuItem[][] {
  const work: ContextMenuItem[] = bound
    ? [
        { label: 'Open chat', icon: 'i-lucide-message-square' },
        { label: 'Review changes', icon: 'i-lucide-git-compare' },
        { label: 'Preview', icon: 'i-lucide-monitor-play' },
        { label: 'Land', icon: 'i-lucide-git-merge' },
        {
          label: 'Worktree',
          icon: 'i-lucide-folder-tree',
          children: [
            [
              { label: 'Re-run in a new worktree', icon: 'i-lucide-rotate-ccw' },
              { label: 'Discard worktree', icon: 'i-lucide-trash', color: 'error' }
            ]
          ]
        }
      ]
    : [
        { label: 'Start work', icon: 'i-lucide-play', kbd: ['meta', 'enter'] },
        {
          label: 'Start with',
          icon: 'i-lucide-sparkles',
          children: [
            [
              { label: 'Vivi', icon: 'i-lucide-paw-print' },
              { label: 'Cid', icon: 'i-lucide-paw-print' }
            ],
            [
              { label: 'Claude Code', icon: 'i-lucide-bot' },
              { label: 'Codex', icon: 'i-lucide-bot' },
              { label: 'Kiro', icon: 'i-lucide-bot' }
            ]
          ]
        },
        { label: 'Assign to this chat', icon: 'i-lucide-message-square-plus' }
      ]
  return [
    work,
    [
      { label: 'Open', icon: 'i-lucide-panel-right-open', kbd: ['enter'] },
      { label: 'Rename', icon: 'i-lucide-pencil', kbd: ['F2'] },
      {
        label: 'Move to',
        icon: 'i-lucide-arrow-right-left',
        children: [COLUMNS.map((c) => ({ label: c.title }))]
      },
      {
        label: 'Set',
        icon: 'i-lucide-sliders-horizontal',
        children: [
          [
            { label: 'Priority', icon: 'i-lucide-chevrons-up' },
            { label: 'Assignee', icon: 'i-lucide-user-round' },
            { label: 'Workstream', icon: 'i-lucide-layers-3' },
            { label: 'Blocked…', icon: 'i-lucide-octagon-alert' }
          ]
        ]
      },
      { label: 'Pin to chat', icon: 'i-lucide-pin' },
      { label: 'Open in wiki', icon: 'i-lucide-book-open' }
    ],
    [
      {
        label: 'Git',
        icon: 'i-lucide-git-branch',
        children: [
          [
            { label: 'Create branch…', icon: 'i-lucide-git-branch-plus' },
            { label: 'Copy branch name', icon: 'i-lucide-copy' },
            { label: 'Copy PR title and footer', icon: 'i-lucide-clipboard' }
          ]
        ]
      },
      { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error', kbd: ['delete'] }
    ]
  ]
}
