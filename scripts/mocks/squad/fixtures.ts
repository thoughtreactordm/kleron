import type { FamiliarLook } from '@renderer/components/panels/familiar/avatar/expression'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'

export type FamiliarState = 'idle' | 'working' | 'needs' | 'waiting' | 'done' | 'paused'

export interface MockFamiliar {
  id: string
  name: string
  domain: string
  outcome: string
  look: FamiliarLook
}

export const VIVI: MockFamiliar = {
  id: 'vivi',
  name: 'Vivi',
  domain: 'Development',
  outcome: 'Keeps main green and your open PRs moving.',
  look: { species: 'frog', color: 'orange', eye: 'amber', tone: 'soft' } as FamiliarLook
}

export const CID: MockFamiliar = {
  id: 'cid',
  name: 'Cid',
  domain: 'Project management',
  outcome: 'Keeps the board honest and the day planned.',
  look: { species: 'owl', color: 'slate', eye: 'ink', tone: 'soft' } as FamiliarLook
}

/** Amber look kept for the side-by-side comparison. */
export const CID_AMBER: MockFamiliar = {
  ...CID,
  look: { species: 'owl', color: 'amber', eye: 'ink', tone: 'soft' } as FamiliarLook
}

export const EXPRESSION: Record<FamiliarState, FamiliarExpression> = {
  idle: 'idle',
  working: 'working',
  needs: 'needs',
  waiting: 'asleep',
  done: 'done',
  paused: 'asleep'
}

export const SPACES = [
  { id: 'kl', name: 'Kleron', live: true, status: 'running' as const, current: true },
  { id: 'os', name: 'Oscine', live: true, status: 'needs-you' as const, current: false },
  { id: 'ks', name: 'Kleron Site', live: true, status: 'idle' as const, current: false }
]

export interface PeekData {
  status: string
  statusColor: string
  attention: string[]
  job?: { title: string; space: string; step: string }
  nextUp: string[]
  tally: { label: string; count: number }[]
  note: string
  banner?: { tone: 'warning' | 'info' | 'neutral'; icon: string; text: string; action?: string }
}

export const PEEK: Record<string, PeekData> = {
  vivi: {
    status: 'Working',
    statusColor: 'success',
    attention: ['Post a reply on PR #409'],
    job: {
      title: 'WS9-4 · Dock tabs keep their width',
      space: 'Kleron',
      step: 'running checks · 14m'
    },
    nextUp: ['WS9-7 · Folder tabs: overflow menu'],
    tally: [
      { label: 'done today', count: 2 },
      { label: 'in review', count: 1 },
      { label: 'next up', count: 1 }
    ],
    note: 'Watching CI on main and 3 open PRs.'
  },
  cid: {
    status: 'Idle',
    statusColor: 'neutral',
    attention: [],
    nextUp: ['WS30-12 · Board: stale In Progress nudge copy'],
    tally: [
      { label: 'done today', count: 1 },
      { label: 'in review', count: 0 },
      { label: 'next up', count: 1 }
    ],
    note: 'Morning pass tomorrow at 09:00.'
  }
}
