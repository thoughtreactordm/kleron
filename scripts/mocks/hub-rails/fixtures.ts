import { MOCK_FAMILIARS } from '../spaces-rail/fixtures'

export const familiars = MOCK_FAMILIARS.slice(0, 3)
export const spaces = [
  { name: 'Harbor', icon: 'i-tabler-sailboat', color: 'text-info' },
  { name: 'Beacon API', icon: 'i-tabler-antenna', color: 'text-success' },
  { name: 'Field Notes', icon: 'i-tabler-notebook', color: 'text-primary' }
]
export const quietViews = [
  {
    label: 'Recap',
    hint: 'Keep the width. Skim the highlights, then expand for individual results.'
  },
  {
    label: 'Strip',
    hint: 'Give chat the space. New decisions appear on the strip without shifting your draft.'
  },
  { label: 'Results', hint: 'Keep recent outcomes and their follow-ups in reach.' }
]
export const hubChats = ['Friday demo', 'Workshop outline', 'Name ideas', 'Launch research']
export const branches = ['demo/charts', 'main', 'docs/quickstart']
export const review = {
  title: hubChats[1],
  space: null,
  who: 'Codex',
  time: 'now',
  question: 'Review the workshop plan',
  detail: 'Plan Mode · Three steps ready for review.',
  result: 'Outline ready for review.'
}
export const jobs = [
  {
    title: 'Build the demo',
    space: 0,
    who: 'Codex',
    linked: true,
    time: '2m',
    detail:
      'The staging API is rate-limited. Fixtures are ready, but won’t include today’s signups.',
    question: 'Which data should the demo use?',
    options: ['Use fixtures', 'Wait for staging'],
    result: 'Demo build ready.'
  },
  {
    title: 'Run smoke tests',
    space: 1,
    who: 'Claude',
    linked: true,
    time: '6m',
    detail: '18 of 24 checks passed. Testing expired sessions next.',
    result: 'All 24 API checks passed.'
  },
  {
    title: 'Check empty states',
    space: 0,
    who: 'Vivi',
    linked: true,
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
    linked: true,
    time: '8m',
    result: 'Created 12 test accounts in staging.'
  },
  {
    title: 'Refresh the charts',
    space: 0,
    who: 'Codex',
    linked: true,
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
  },
  review
]
export type Work = {
  id: number
  title: string
  space: number | null
  who: string
  time: string
  state: 'waiting' | 'running' | 'done'
  linked?: boolean
  detail?: string
  result: string
  question?: string
  options?: string[]
  answer?: string
}
export function source(task: Pick<Work, 'space'>): string {
  return task.space === null ? 'Hub' : spaces[task.space].name
}
export function stateOf(
  quiet: boolean,
  answers: Record<number, string>,
  reviewState: string
): Work[] {
  return jobs
    .flatMap((job, id): Work[] => {
      if (job === review) {
        if (!reviewState) return []
        return [
          {
            ...job,
            id,
            state: reviewState === 'review' ? 'waiting' : 'done',
            result:
              reviewState === 'approved'
                ? 'Plan approved. Waiting for your next message.'
                : 'Changes requested. Feedback sent to Codex.'
          }
        ]
      }
      const done = quiet || !('detail' in job && job.detail)
      return [
        {
          ...job,
          id,
          answer: answers[id],
          state: done ? 'done' : !id && !answers[id] ? 'waiting' : 'running'
        }
      ]
    })
    .sort((a, b) => (parseInt(a.time) || 0) - (parseInt(b.time) || 0))
}
