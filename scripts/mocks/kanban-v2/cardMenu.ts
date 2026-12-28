// One action set for the card's ⋯ menu, its right-click menu and the inspector's
// overflow. Grouped by what you're doing, with the long lists in submenus.
import type { ContextMenuItem } from '@nuxt/ui'
import { COLUMNS } from './fixtures'

export function cardMenu(bound: boolean): ContextMenuItem[][] {
  const work: ContextMenuItem[] = bound
    ? [
        { label: 'Open chat', icon: 'i-tabler-message' },
        { label: 'Review changes', icon: 'i-tabler-git-compare' },
        { label: 'Preview', icon: 'i-tabler-device-desktop-analytics' },
        { label: 'Land', icon: 'i-tabler-git-merge' },
        {
          label: 'Worktree',
          icon: 'i-tabler-binary-tree',
          children: [
            [
              { label: 'Re-run in a new worktree', icon: 'i-tabler-rotate' },
              { label: 'Discard worktree', icon: 'i-tabler-trash', color: 'error' }
            ]
          ]
        }
      ]
    : [
        { label: 'Start work', icon: 'i-tabler-player-play', kbd: ['meta', 'enter'] },
        {
          label: 'Start with',
          icon: 'i-tabler-sparkles',
          children: [
            [
              { label: 'Vivi', icon: 'i-tabler-paw' },
              { label: 'Cid', icon: 'i-tabler-paw' }
            ],
            [
              { label: 'Claude Code', icon: 'i-tabler-robot' },
              { label: 'Codex', icon: 'i-tabler-robot' },
              { label: 'Kiro', icon: 'i-tabler-robot' }
            ]
          ]
        },
        { label: 'Assign to this chat', icon: 'i-tabler-message-2-plus' }
      ]
  return [
    work,
    [
      { label: 'Open', icon: 'i-tabler-layout-sidebar-right-expand', kbd: ['enter'] },
      { label: 'Rename', icon: 'i-tabler-pencil', kbd: ['F2'] },
      {
        label: 'Move to',
        icon: 'i-tabler-arrows-left-right',
        children: [COLUMNS.map((c) => ({ label: c.title }))]
      },
      {
        label: 'Set',
        icon: 'i-tabler-adjustments-horizontal',
        children: [
          [
            { label: 'Priority', icon: 'i-tabler-chevrons-up' },
            { label: 'Assignee', icon: 'i-tabler-user' },
            { label: 'Workstream', icon: 'i-tabler-stack-3' },
            { label: 'Blocked…', icon: 'i-tabler-alert-octagon' }
          ]
        ]
      },
      { label: 'Pin to chat', icon: 'i-tabler-pin' },
      { label: 'Open in wiki', icon: 'i-tabler-book' }
    ],
    [
      {
        label: 'Git',
        icon: 'i-tabler-git-branch',
        children: [
          [
            { label: 'Create branch…', icon: 'i-tabler-git-branch' },
            { label: 'Copy branch name', icon: 'i-tabler-copy' },
            { label: 'Copy PR title and footer', icon: 'i-tabler-clipboard' }
          ]
        ]
      },
      { label: 'Delete', icon: 'i-tabler-trash', color: 'error', kbd: ['delete'] }
    ]
  ]
}
