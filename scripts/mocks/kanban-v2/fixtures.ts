// Kanban v2 mock fixtures: one board holding every state the v2 surfaces must carry.
import { CID, EXPRESSION, VIVI, type FamiliarState, type MockFamiliar } from '../squad/fixtures'

export { CID, EXPRESSION, VIVI }
export type { FamiliarState, MockFamiliar }

/** Card properties the user can show or hide, per board (Notion-style). */
export type CardProperty =
  | 'priority'
  | 'id'
  | 'ticket'
  | 'workstream'
  | 'labels'
  | 'wave'
  | 'effort'
  | 'repo'
  | 'dependencies'
  | 'excerpt'
  | 'ship'
  | 'assignee'

export const PROPERTIES: { id: CardProperty; label: string; icon: string }[] = [
  { id: 'ship', label: 'Ship track', icon: 'i-lucide-route' },
  { id: 'assignee', label: 'Assignee', icon: 'i-lucide-user-round' },
  { id: 'priority', label: 'Priority', icon: 'i-lucide-chevrons-up' },
  { id: 'id', label: 'Card ID', icon: 'i-lucide-hash' },
  { id: 'ticket', label: 'Ticket key', icon: 'i-lucide-ticket' },
  { id: 'workstream', label: 'Workstream', icon: 'i-lucide-layers-3' },
  { id: 'labels', label: 'Labels', icon: 'i-lucide-tag' },
  { id: 'wave', label: 'Wave', icon: 'i-lucide-layers' },
  { id: 'effort', label: 'Effort', icon: 'i-lucide-gauge' },
  { id: 'repo', label: 'Repo', icon: 'i-lucide-folder-git-2' },
  { id: 'dependencies', label: 'Dependencies', icon: 'i-lucide-link' },
  { id: 'excerpt', label: 'Description', icon: 'i-lucide-text' }
]

export const PRESETS: Record<string, CardProperty[]> = {
  Focused: ['ship', 'assignee', 'priority'],
  Jira: ['ship', 'assignee', 'priority', 'ticket', 'labels'],
  Everything: PROPERTIES.map((p) => p.id)
}

// ── Ship track: the path from a card to merged code ───────────────────────────

export type StepState = 'todo' | 'active' | 'done' | 'failed' | 'waiting'
export type StepId = 'branch' | 'checks' | 'pr' | 'review' | 'merged'

export const STEPS: { id: StepId; label: string; icon: string }[] = [
  { id: 'branch', label: 'Branch', icon: 'i-lucide-git-branch' },
  { id: 'checks', label: 'Checks', icon: 'i-lucide-list-checks' },
  { id: 'pr', label: 'Pull request', icon: 'i-lucide-git-pull-request' },
  { id: 'review', label: 'Review', icon: 'i-lucide-eye' },
  { id: 'merged', label: 'Merged', icon: 'i-lucide-git-merge' }
]

export interface Track {
  steps: Record<StepId, StepState>
  /** One plain sentence for where the work is right now. */
  now: string
  branch?: string
  pr?: string
}

// ── Workstreams (lanes) ───────────────────────────────────────────────────────

export interface Workstream {
  tag: string
  name: string
  color: string
  ticket?: { key: string; status: string; drift?: boolean }
  wave?: string
}

export const WORKSTREAMS: Workstream[] = [
  {
    tag: 'WS51',
    name: 'Review gate',
    color: 'violet',
    ticket: { key: 'ENG-1500', status: 'In Progress' }
  },
  {
    tag: 'WS50',
    name: 'Jira intake',
    color: 'sky',
    ticket: { key: 'ENG-1420', status: 'In Progress', drift: true }
  },
  { tag: 'WS52', name: 'Timesheet', color: 'emerald' }
]

// ── Cards ────────────────────────────────────────────────────────────────────

export type Assignee =
  { kind: 'familiar'; familiar: MockFamiliar } | { kind: 'agent'; name: string } | { kind: 'me' }

export type Live =
  | { kind: 'familiar'; familiar: MockFamiliar; state: FamiliarState; text: string }
  | { kind: 'ask'; text: string; options: MockFamiliar[] }
  | { kind: 'agent'; text: string }

export interface MockCard {
  id: string
  title: string
  status: string
  priority: 'none' | 'low' | 'medium' | 'high' | 'urgent'
  ws?: string
  ticket?: string
  labels?: string[]
  wave?: string
  effort?: string
  repo?: string
  dependsOn?: string[]
  excerpt?: string
  assignees?: Assignee[]
  blocked?: string
  live?: Live
  track?: Track
  needs?: NeedKind[]
  filedBy?: { familiar: MockFamiliar; from: string }
}

export type NeedKind = 'ask' | 'failed' | 'review' | 'drift' | 'blocked'

export const COLUMNS = [
  { id: 'backlog', title: 'Backlog' },
  { id: 'agent-todo', title: 'Agent To Do' },
  { id: 'todo', title: 'To Do' },
  { id: 'in-progress', title: 'In Progress', wip: 4 },
  { id: 'in-review', title: 'In Review' },
  { id: 'done', title: 'Done' }
]

const ME: Assignee = { kind: 'me' }
const V: Assignee = { kind: 'familiar', familiar: VIVI }
const C: Assignee = { kind: 'familiar', familiar: CID }

const s = (
  branch: StepState,
  checks: StepState,
  pr: StepState,
  review: StepState,
  merged: StepState
): Record<StepId, StepState> => ({ branch, checks, pr, review, merged })

export const CARDS: MockCard[] = [
  // WS51 Review gate
  {
    id: 'WS51-4',
    title: 'Ask agent to review from the verdict bar',
    status: 'backlog',
    priority: 'low',
    ws: 'WS51',
    ticket: 'ENG-1505',
    effort: 'S',
    filedBy: { familiar: CID, from: 'Review of WS51-1' }
  },
  {
    id: 'WS51-2',
    title: 'Verdict bar: approve or request changes',
    status: 'todo',
    priority: 'high',
    ws: 'WS51',
    ticket: 'ENG-1502',
    wave: 'Wave 1',
    effort: 'M',
    labels: ['review'],
    excerpt: 'Top-of-tab bar with the verdict, the drafts count and Submit.',
    live: { kind: 'ask', text: 'Who takes this?', options: [VIVI, CID] },
    needs: ['ask']
  },
  {
    id: 'WS51-3',
    title: 'Gutter and comment threads under the range',
    status: 'in-progress',
    priority: 'high',
    ws: 'WS51',
    ticket: 'ENG-1503',
    wave: 'Wave 1',
    effort: 'L',
    repo: 'kleron',
    labels: ['review', 'editor'],
    excerpt: 'Hover gutter, shift-click for ranges, block widgets for threads.',
    assignees: [ME, V],
    live: { kind: 'familiar', familiar: VIVI, state: 'working', text: 'Vivi is writing tests' },
    track: {
      steps: s('done', 'active', 'todo', 'todo', 'todo'),
      now: 'Checks running, 1 of 3 done',
      branch: 'ENG-1503/review-gutter'
    }
  },
  {
    id: 'WS51-1',
    title: 'Review tab opens the diff in review mode',
    status: 'in-review',
    priority: 'high',
    ws: 'WS51',
    ticket: 'ENG-1501',
    wave: 'Wave 1',
    labels: ['review'],
    assignees: [C],
    live: { kind: 'familiar', familiar: CID, state: 'needs', text: 'Cid wants your review' },
    needs: ['review'],
    track: {
      steps: s('done', 'done', 'done', 'waiting', 'todo'),
      now: 'Waiting on your review',
      branch: 'ENG-1501/review-tab',
      pr: '#412'
    }
  },
  {
    id: 'WS51-0',
    title: 'Blocked is a flag, not a column',
    status: 'done',
    priority: 'low',
    ws: 'WS51',
    assignees: [V],
    track: { steps: s('done', 'done', 'done', 'done', 'done'), now: 'Merged 2d ago', pr: '#401' }
  },

  // WS50 Jira intake
  {
    id: 'WS50-14',
    title: 'Pull the sub-task assignee into the ticket view',
    status: 'backlog',
    priority: 'none',
    ws: 'WS50',
    ticket: 'ENG-1488',
    labels: ['jira']
  },
  {
    id: 'WS50-9',
    title: 'Bind a workstream to a Jira Story by URL',
    status: 'todo',
    priority: 'urgent',
    ws: 'WS50',
    ticket: 'ENG-1423',
    labels: ['jira', 'intake'],
    dependsOn: ['WS50-8'],
    assignees: [ME],
    blocked: 'Waiting on the Jira API token scope',
    needs: ['blocked']
  },
  {
    id: 'WS50-11',
    title: 'Drift diff modal with Mark reviewed',
    status: 'in-progress',
    priority: 'medium',
    ws: 'WS50',
    ticket: 'ENG-1490',
    repo: 'kleron-site',
    assignees: [{ kind: 'agent', name: 'Claude Code (Opus)' }],
    live: { kind: 'agent', text: 'Claude stopped after 3 failed runs' },
    needs: ['failed'],
    track: {
      steps: s('done', 'failed', 'todo', 'todo', 'todo'),
      now: '2 checks failed, stuck after 3 tries',
      branch: 'ENG-1490/drift-modal'
    }
  },
  {
    id: 'WS50-8',
    title: 'Jira Cloud adapter: pull the Story and sub-tasks',
    status: 'in-review',
    priority: 'medium',
    ws: 'WS50',
    ticket: 'ENG-1422',
    labels: ['jira', 'adapter', 'backend', 'auth'],
    assignees: [ME],
    track: {
      steps: s('done', 'done', 'done', 'active', 'todo'),
      now: 'Checks passed 8m ago, ready to land',
      branch: 'ENG-1422/jira-adapter',
      pr: '#409'
    }
  },
  {
    id: 'WS50-6',
    title: 'Local board by default',
    status: 'done',
    priority: 'medium',
    ws: 'WS50',
    assignees: [ME],
    track: { steps: s('done', 'done', 'done', 'done', 'done'), now: 'Merged 4d ago', pr: '#398' }
  },

  // WS52 Timesheet
  {
    id: 'WS52-4',
    title: 'Timesheet rounding rules',
    status: 'backlog',
    priority: 'low',
    ws: 'WS52',
    labels: ['design'],
    effort: 'S',
    excerpt: 'Round to the nearest 15 minutes by default, and let the user pick 5, 10, 15 or 30.'
  },
  {
    id: 'WS52-1',
    title: 'Start and stop the timer from the bottom bar',
    status: 'in-progress',
    priority: 'medium',
    ws: 'WS52',
    labels: ['ui'],
    assignees: [ME],
    track: {
      steps: s('done', 'todo', 'todo', 'todo', 'todo'),
      now: 'On ws52/timer, no checks yet',
      branch: 'ws52/timer'
    }
  },

  // No workstream
  {
    id: 'K-31',
    title: 'Fix priority hidden on cards without labels',
    status: 'todo',
    priority: 'medium',
    labels: ['bug']
  }
]

export const TRIAGE = [
  { title: 'Flaky e2e: kanban drag test times out', from: CID },
  { title: 'Unused agentMenuItems in the card menu', from: VIVI },
  { title: 'Streams view scrolls sideways under 1300px', from: VIVI }
]

export const ACTIVITY: Record<string, { who: MockFamiliar | 'me'; text: string; when: string }[]> =
  {
    'WS51-3': [
      { who: VIVI, text: 'started the checks run', when: '2m' },
      { who: VIVI, text: 'pushed 3 commits to ENG-1503/review-gutter', when: '12m' },
      { who: 'me', text: 'handed the card to Vivi', when: '41m' },
      { who: 'me', text: 'created the branch', when: '1h' }
    ]
  }
