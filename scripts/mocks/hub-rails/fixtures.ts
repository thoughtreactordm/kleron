import { MOCK_FAMILIARS } from '../spaces-rail/fixtures'

export const familiars = MOCK_FAMILIARS.slice(0, 3)
export const spaces = [
  { name: 'Harbor', icon: 'i-tabler-sailboat', color: 'text-info' },
  { name: 'Beacon API', icon: 'i-tabler-antenna', color: 'text-success' },
  { name: 'Field Notes', icon: 'i-tabler-notebook', color: 'text-primary' }
]
export const views = [
  { label: 'A · Activity', hint: 'What’s happening right now?' },
  { label: 'B · Spaces', hint: 'How’s each project doing?' },
  { label: 'C · Plans', hint: 'What stands between me and the goal?' }
]
export const scenarios = ['Demo day', '3 decisions', 'All clear']
export const jobs = [
  {
    title: 'Build the demo',
    space: 0,
    who: 'Codex',
    plan: 0,
    time: '2m',
    detail:
      'The staging API is rate-limited. Fixtures are ready, but won’t include today’s signups.',
    question: 'Which data should the demo use?',
    options: ['Use fixtures', 'Wait for staging'],
    result: 'Demo built using fixtures.'
  },
  {
    title: 'Run smoke tests',
    space: 1,
    who: 'Claude',
    plan: 0,
    time: '6m',
    detail: '18 of 24 checks passed. Testing expired sessions next.',
    question: 'Retry the two flaky login checks?',
    options: ['Retry both', 'Skip for now'],
    result: 'All 24 API checks passed.'
  },
  {
    title: 'Check empty states',
    space: 0,
    who: 'Vivi',
    plan: 0,
    time: '4m',
    detail: 'Comparing the dashboard at phone and desktop widths.',
    result: 'Both layouts passed.'
  },
  {
    title: 'Review navigation',
    space: 2,
    who: 'Rydia',
    plan: 1,
    time: '1m',
    detail: 'Two guides link to the old installation page.',
    question: 'Update the links in both guides?',
    options: ['Update links', 'Leave a note'],
    result: 'Found two outdated links.'
  },
  {
    title: 'Seed test accounts',
    space: 1,
    who: 'Claude',
    plan: 0,
    time: '8m',
    result: 'Created 12 test accounts in staging.'
  },
  {
    title: 'Refresh the charts',
    space: 0,
    who: 'Codex',
    plan: 0,
    time: '14m',
    result: 'Updated all four chart components.'
  },
  {
    title: 'Audit broken links',
    space: 2,
    who: 'Pip',
    plan: 1,
    time: '22m',
    result: 'Checked 46 pages. Two redirects need review.'
  }
]
export const plans = ['Friday demo', 'Docs refresh']
export type Work = (typeof jobs)[number] & {
  id: number
  state: 'waiting' | 'done' | 'running'
  answer?: string
}
export function stateOf(scenario: string, answers: Record<number, string>): Work[] {
  return jobs.map((job, id) => ({
    ...job,
    id,
    answer: answers[id],
    state:
      scenario === scenarios[2] || id >= 4
        ? 'done'
        : job.question && !answers[id] && (id === 0 || scenario === scenarios[1])
          ? 'waiting'
          : 'running'
  }))
}
