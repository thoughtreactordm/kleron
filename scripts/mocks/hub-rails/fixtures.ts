import { MOCK_FAMILIARS } from '../spaces-rail/fixtures'

export const familiars = MOCK_FAMILIARS.slice(0, 3)
export const spaces = [
  { name: 'Harbor', icon: 'i-tabler-sailboat', color: 'text-info' },
  { name: 'Beacon API', icon: 'i-tabler-antenna', color: 'text-success' },
  { name: 'Field Notes', icon: 'i-tabler-notebook', color: 'text-primary' }
]
export const hubChats = ['Friday demo', 'Workshop outline', 'Name ideas', 'Launch research']
export const branches = ['demo/charts', 'main', 'docs/quickstart']
export const jobs = [
  {
    title: 'Build the demo',
    space: 0,
    who: 'Codex',
    time: '2m',
    detail:
      'The staging server is rate-limited. I can use sample data and switch back for the rehearsal.',
    question: 'Can I use sample data for the demo?',
    options: ['Use sample data', 'Wait for staging'],
    result: 'Demo build ready.'
  },
  {
    title: 'Run smoke tests',
    space: 1,
    who: 'Claude',
    time: '6m',
    detail: '18 of 24 checks passed. Testing expired sessions next.',
    result: 'All 24 API checks passed.'
  },
  {
    title: 'Check empty states',
    space: 0,
    who: 'Vivi',
    time: '4m',
    detail: 'Comparing the dashboard at phone and desktop widths.',
    result: 'Both layouts passed.'
  },
  {
    title: 'Review navigation',
    space: 2,
    who: 'Rydia',
    time: '1m',
    detail: 'Two guides link to the old installation page.',
    result: 'Found two outdated links.'
  },
  {
    title: 'Seed test accounts',
    space: 1,
    who: 'Claude',
    time: '8m',
    result: 'Created 12 test accounts in staging.'
  },
  {
    title: 'Refresh the charts',
    space: 0,
    who: 'Codex',
    time: '14m',
    result: 'Updated all four chart components.'
  },
  {
    title: 'Audit broken links',
    space: 2,
    who: 'Pip',
    time: '22m',
    result: 'Checked 46 pages. Two redirects need review.'
  },
  {
    title: hubChats[2],
    space: null,
    who: 'Claude',
    time: '9m',
    result: 'Shortlist ready. Tidepool, Keel and Cove are the strongest names.'
  },
  {
    title: hubChats[3],
    space: null,
    who: 'Codex',
    time: '3m',
    detail: 'Comparing launch checklists for small desktop apps.',
    result: 'Compared five launch checklists and pulled out common gaps.'
  }
]
export type Work = (typeof jobs)[number]

export function source(task: Work): string {
  return task.space === null ? 'Hub' : spaces[task.space].name
}
