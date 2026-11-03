import { describe, expect, it } from 'vitest'
import { landBody, landSummary, landTitle, type LandPrInput } from '../chainLand'

const input: LandPrInput = {
  workstream: { tag: 'WS31', name: 'Familiar' },
  base: '0-27-0/integration',
  phaseBranch: 'familiar/ws31-2',
  merged: [
    {
      ref: 'WS31-40',
      title: 'Chain scheduler',
      sha: '8024fba0c1d2e3f4',
      handoff: 'Built chainSelect.\nLater cards: keep the topological order.'
    },
    { ref: 'WS31-41', title: 'Host checks', sha: 'c8ee21f5aa' }
  ],
  skipped: [{ ref: 'WS31-42', title: 'Phase branch', reason: 'skipped by you' }],
  humanOnly: [{ ref: 'WS31-49', title: 'Acceptance' }],
  commands: ['npm run lint', 'npm run typecheck'],
  checks: {
    takenAt: 1,
    sha: '9f00ba1234',
    passed: true,
    results: [
      { command: 'npm run lint', exitCode: 0, durationMs: 1, newFailures: [] },
      { command: 'npm run typecheck', exitCode: 2, durationMs: 1, newFailures: [] }
    ]
  },
  baseMerge: { sha: '9f00ba1234' }
}

describe('the land PR, built with no model (WS31-45)', () => {
  it('names the landing by its phase branch in the title, body and approval summary', () => {
    expect(landTitle(input)).toBe('WS31 Familiar: familiar/ws31-2')
    expect(landBody(input)).toMatchInlineSnapshot(`
      "**WS31 Familiar**: 2 cards, each merged into \`familiar/ws31-2\` once the host checks passed.

      ## Merged

      ### WS31-40 · Chain scheduler (\`8024fba\`)

      Built chainSelect.
      Later cards: keep the topological order.

      ### WS31-41 · Host checks (\`c8ee21f\`)

      No handoff note.

      ## Skipped
      - WS31-42 · Phase branch: skipped by you

      ## Left for you
      - WS31-49 · Acceptance

      ## Checks
      The host ran the project access's checks on \`9f00ba1\`:

      - \`npm run lint\`: passed
      - \`npm run typecheck\`: no new failures (exit 2, as on the base)

      \`0-27-0/integration\` moved during the chain, so the host merged it in at \`9f00ba1\` and ran the checks again on the result.
      "
    `)
    expect(`${landTitle(input)}\n${landBody(input)}`).not.toMatch(/episode/i)
    expect(landSummary(input)).toBe(
      'Land WS31 familiar/ws31-2 into 0-27-0/integration: 2 merged (WS31-40, WS31-41), 1 skipped, ' +
        'checks passed. Left for you: WS31-49.'
    )
  })

  it('says so when the access runs no checks, and leaves out empty sections', () => {
    const bare = {
      ...input,
      workstream: { tag: 'WS7', name: 'WS7' },
      skipped: [],
      humanOnly: [],
      commands: [],
      checks: undefined,
      baseMerge: undefined
    }
    expect(landTitle(bare)).toBe('WS7: familiar/ws31-2')
    const body = landBody(bare)
    expect(body).toContain('## Checks\nThe project access runs no host checks.')
    expect(body).not.toMatch(/## Skipped|## Left for you|moved during the chain/)
    expect(landSummary(bare)).toBe(
      'Land WS7 familiar/ws31-2 into 0-27-0/integration: 2 merged (WS31-40, WS31-41), no host checks.'
    )
  })
})
