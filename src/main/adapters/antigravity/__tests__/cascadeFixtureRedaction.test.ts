// @vitest-environment node
// Fails if a committed Cascade fixture leaks anything from the machine it was
// recorded on (WS21-31, after avenor's TestRPC115FixturesAreRedacted).
import { readFileSync } from 'node:fs'
import * as os from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FIXTURE_DIR, fixtureNames } from './cascadeFixtures'

const home = os.homedir()
const homeForms = [home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')].filter(
  (h) => h.length > 0
)

const LEAKS: Array<[string, RegExp]> = [
  ['Windows drive path', /\b[A-Za-z]:[\\/]/],
  ['POSIX home path', /\/(?:Users|home)\//],
  ['loopback port', /127\.0\.0\.1:\d/],
  ['localhost port', /localhost:\d/],
  ['query token', /token=(?!<token>)/],
  ['bearer token', /Bearer (?!<token>)/],
  ['private key', /-----BEGIN/],
  ['pid', /"pid":\s*(?!0[,}\s])/]
]

describe('committed Cascade fixtures are redacted', () => {
  const names = fixtureNames()
  it.skipIf(names.length === 0)('no fixture leaks a path, port, token, key or pid', () => {
    const problems: string[] = []
    for (const name of names) {
      const lines = readFileSync(join(FIXTURE_DIR, `${name}.ndjson`), 'utf8').split('\n')
      lines.forEach((line, i) => {
        for (const form of homeForms) {
          if (line.includes(form)) problems.push(`${name}.ndjson:${i + 1}: home path`)
        }
        for (const [label, re] of LEAKS) {
          if (re.test(line)) problems.push(`${name}.ndjson:${i + 1}: ${label}`)
        }
      })
    }
    expect(problems).toEqual([])
  })
})
