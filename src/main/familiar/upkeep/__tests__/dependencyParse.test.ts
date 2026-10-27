import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import type { UpkeepFinding } from '../../../../shared/familiar/types'
import {
  majorsBehind,
  parseCargoAudit,
  parseGovulncheck,
  parseNpmAudit,
  parseNpmOutdated,
  parsePipAudit,
  parsePipOutdated,
  parsePnpmAudit,
  parseYarnAudit
} from '../templates/dependencyParse'

const npmAudit = fs.readFileSync(path.join(__dirname, 'fixtures', 'npm-audit.json'), 'utf8')
const npmOutdated = fs.readFileSync(path.join(__dirname, 'fixtures', 'npm-outdated.json'), 'utf8')

function keysOf(findings: UpkeepFinding[]): string[] {
  return findings.map((finding) => finding.key)
}

describe('parseNpmAudit', () => {
  const findings = parseNpmAudit(npmAudit)

  it('maps critical to high and keeps the GHSA id', () => {
    expect(
      findings.find((f) => f.key === 'npm:@simple-git/argv-parser@GHSA-v5rq-49vh-5v5c')
    ).toEqual({
      key: 'npm:@simple-git/argv-parser@GHSA-v5rq-49vh-5v5c',
      severity: 'high',
      title:
        '@simple-git/argv-parser: simple-git: `VISUAL` editor environment variable is omitted from unsafe editor detection',
      body: [
        '- severity: critical',
        '- affected: <2.0.1',
        '- fixed: simple-git@4.0.2',
        '- https://github.com/advisories/GHSA-v5rq-49vh-5v5c',
        '- direct: no'
      ].join('\n')
    })
  })

  it('maps moderate to warn', () => {
    const humanfs = findings.find((f) => f.key === 'npm:@humanfs/node@GHSA-p498-v437-472g')
    expect(humanfs?.severity).toBe('warn')
    expect(humanfs?.body).toContain('severity: moderate')
    expect(humanfs?.body).toContain('direct: no')
  })

  it('skips a string via and keeps the advisory object', () => {
    const vue = findings.filter((f) => f.key.startsWith('npm:@vue/server-renderer@'))
    expect(vue.map((f) => f.key)).toEqual(['npm:@vue/server-renderer@GHSA-g2v6-rqmx-r4w6'])
    expect(vue[0]?.severity).toBe('high')
  })

  it('uses each advisory severity, not the package rollup', () => {
    expect(
      findings.find((f) => f.key === 'npm:@modelcontextprotocol/sdk@GHSA-6prh-2h8m-c8cw')?.severity
    ).toBe('warn')
    expect(
      findings.find((f) => f.key === 'npm:@modelcontextprotocol/sdk@GHSA-6qxp-vccf-f47h')?.body
    ).toContain('direct: yes')
  })

  it('sorts and dedupes by key', () => {
    const keys = keysOf(findings)
    expect(keys).toEqual([...keys].sort())
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toHaveLength(20)
  })

  it('falls back to the advisory source when there is no url', () => {
    const text = `{
      "vulnerabilities": {
        "lodash": {
          "name": "lodash",
          "severity": "low",
          "isDirect": true,
          "via": [
            { "source": 42, "title": "No url", "severity": "low", "range": "<4.17.21" },
            "nested"
          ],
          "fixAvailable": false
        }
      }
    }`
    expect(parseNpmAudit(text)).toEqual([
      {
        key: 'npm:lodash@42',
        severity: 'warn',
        title: 'lodash: No url',
        body: '- severity: low\n- affected: <4.17.21\n- direct: yes'
      }
    ])
  })
})

describe('parsePnpmAudit', () => {
  const text = `{
    "advisories": {
      "100": {
        "id": 100,
        "module_name": "left-pad",
        "severity": "critical",
        "title": "Prototype pollution",
        "url": "https://github.com/advisories/GHSA-9999-8888-7777",
        "vulnerable_versions": "<1.2.0",
        "patched_versions": ">=1.2.0",
        "github_advisory_id": "GHSA-1111-2222-3333"
      },
      "200": {
        "id": 200,
        "module_name": "debug",
        "severity": "moderate",
        "title": "ReDoS",
        "url": "https://github.com/advisories/GHSA-dddd-eeee-ffff",
        "vulnerable_versions": "<4.3.1",
        "patched_versions": ">=4.3.1"
      },
      "789": {
        "id": 789,
        "module_name": "ms",
        "severity": "low",
        "title": "No advisory url",
        "vulnerable_versions": "<2.1.3",
        "patched_versions": ">=2.1.3"
      }
    }
  }`

  it('prefers github_advisory_id, then the url, then the numeric id', () => {
    const findings = parsePnpmAudit(text)
    expect(keysOf(findings)).toEqual([
      'pnpm:debug@GHSA-dddd-eeee-ffff',
      'pnpm:left-pad@GHSA-1111-2222-3333',
      'pnpm:ms@789'
    ])
    expect(findings.map((f) => f.severity)).toEqual(['warn', 'high', 'warn'])
    expect(findings[1]?.body).toContain('fixed: >=1.2.0')
    expect(findings[1]?.title).toBe('left-pad: Prototype pollution')
  })
})

describe('parseYarnAudit', () => {
  const text = [
    '{"type":"auditAdvisory","data":{"advisory":{"id":1064,"module_name":"lodash","severity":"high","title":"Prototype Pollution","url":"https://github.com/advisories/GHSA-35jh-r3h4-6jhm","vulnerable_versions":"<4.17.21","patched_versions":">=4.17.21","github_advisory_id":"GHSA-35jh-r3h4-6jhm"}}}',
    '{"type":"auditAdvisory","data":{"advisory":{"id":1064,"module_name":"lodash","severity":"high","title":"Prototype Pollution (second path)","url":"https://github.com/advisories/GHSA-35jh-r3h4-6jhm","vulnerable_versions":"<4.17.21","patched_versions":">=4.17.21","github_advisory_id":"GHSA-35jh-r3h4-6jhm"}}}',
    '{"type":"auditSummary","data":{"vulnerabilities":{"high":1},"dependencies":1}}',
    'not json',
    '{"type":"auditAdvisory","data":{"advisory":{"id":7,"module_name":"debug","severity":"low","title":"No url","vulnerable_versions":"<4.0.0"}}}'
  ].join('\n')

  it('reads advisory lines, drops the rest, and keeps the first of a repeated key', () => {
    expect(parseYarnAudit(text)).toEqual([
      {
        key: 'yarn:debug@7',
        severity: 'warn',
        title: 'debug: No url',
        body: '- severity: low\n- affected: <4.0.0'
      },
      {
        key: 'yarn:lodash@GHSA-35jh-r3h4-6jhm',
        severity: 'high',
        title: 'lodash: Prototype Pollution',
        body: [
          '- severity: high',
          '- affected: <4.17.21',
          '- fixed: >=4.17.21',
          '- https://github.com/advisories/GHSA-35jh-r3h4-6jhm'
        ].join('\n')
      }
    ])
  })
})

describe('parsePipAudit', () => {
  const wrapped = `{
    "dependencies": [
      {
        "name": "flask",
        "version": "0.12.2",
        "vulns": [
          {
            "id": "PYSEC-2019-179",
            "fix_versions": ["1.0"],
            "aliases": ["CVE-2019-1010083"],
            "description": "Denial of service via a malformed request"
          }
        ]
      }
    ]
  }`

  const bare = `[
    {
      "name": "jinja2",
      "version": "2.10",
      "vulns": [
        {
          "id": "PYSEC-2019-220",
          "fix_versions": ["2.10.1", "2.11.0"],
          "aliases": [],
          "description": "Sandbox escape"
        }
      ]
    }
  ]`

  it('reads the dependencies object and a top-level array', () => {
    expect(parsePipAudit(wrapped)).toEqual([
      {
        key: 'pip:flask@PYSEC-2019-179',
        severity: 'warn',
        title: 'flask: Denial of service via a malformed request',
        body: '- severity: warn\n- installed: 0.12.2\n- fixed: 1.0'
      }
    ])
    expect(keysOf(parsePipAudit(bare, 'uv'))).toEqual(['uv:jinja2@PYSEC-2019-220'])
    expect(parsePipAudit(bare, 'uv')[0]?.body).toContain('fixed: 2.10.1, 2.11.0')
    expect(keysOf(parsePipAudit(bare, 'poetry'))).toEqual(['poetry:jinja2@PYSEC-2019-220'])
  })

  it('trims a long description to one 200-character title', () => {
    const description = 'x'.repeat(250)
    const text = JSON.stringify({
      dependencies: [
        { name: 'pkg', version: '1.0.0', vulns: [{ id: 'PYSEC-1', fix_versions: [], description }] }
      ]
    })
    const [finding] = parsePipAudit(text)
    expect(finding?.title.length).toBe(200)
    expect(finding?.title.startsWith('pkg: xxx')).toBe(true)
  })
})

describe('parseCargoAudit', () => {
  const text = `{
    "vulnerabilities": {
      "list": [
        {
          "advisory": {
            "id": "RUSTSEC-2021-0001",
            "package": "smallvec",
            "title": "Buffer overflow",
            "url": "https://rustsec.org/advisories/RUSTSEC-2021-0001",
            "cvss": null
          },
          "package": { "name": "smallvec", "version": "1.6.0" },
          "versions": { "patched": ["1.6.1"] }
        }
      ]
    }
  }`

  it('reports the installed crate and the patched version', () => {
    expect(parseCargoAudit(text)).toEqual([
      {
        key: 'cargo:smallvec@RUSTSEC-2021-0001',
        severity: 'warn',
        title: 'smallvec: Buffer overflow',
        body: [
          '- severity: warn',
          '- installed: 1.6.0',
          '- fixed: 1.6.1',
          '- https://rustsec.org/advisories/RUSTSEC-2021-0001'
        ].join('\n')
      }
    ])
    expect(parseCargoAudit('{"vulnerabilities":{}}')).toEqual([])
  })
})

describe('parseGovulncheck', () => {
  // Finding first, so the OSV summary has to be collected before emit. The
  // summary and the progress message both contain a '}' inside a JSON string.
  const text = [
    `{
  "finding": {
    "osv": "GO-2024-0001",
    "fixed_version": "v1.2.3",
    "trace": [
      { "module": "example.com/mod", "version": "v0.9.0" },
      { "module": "example.com/app", "version": "v0.0.1" }
    ]
  }
}`,
    `{
  "osv": {
    "id": "GO-2024-0001",
    "summary": "rejects a \\"}\\" sequence",
    "aliases": ["CVE-2024-1"]
  }
}`,
    '{ "progress": { "message": "done }" } }',
    `{
  "finding": {
    "osv": "GO-2024-0001",
    "fixed_version": "v1.2.3",
    "trace": [
      { "module": "example.com/mod", "version": "v0.9.0" }
    ]
  }
}`
  ].join('\n')

  it('pairs the top trace module with the OSV summary and drops duplicates', () => {
    expect(parseGovulncheck(text)).toEqual([
      {
        key: 'go:example.com/mod@GO-2024-0001',
        severity: 'warn',
        title: 'example.com/mod: rejects a "}" sequence',
        body: '- severity: warn\n- installed: v0.9.0\n- fixed: v1.2.3'
      }
    ])
  })
})

describe('parseNpmOutdated', () => {
  it('reports majors only', () => {
    expect(parseNpmOutdated(npmOutdated)).toEqual([
      {
        key: 'npm:@agentclientprotocol/sdk@major2',
        severity: 'info',
        title: '@agentclientprotocol/sdk 1.6.0 → 2.0.2',
        body: '- current: 1.6.0\n- wanted: 1.9.0\n- latest: 2.0.2'
      },
      {
        key: 'npm:@biomejs/js-api@major6',
        severity: 'info',
        title: '@biomejs/js-api 4.0.0 → 6.1.0',
        body: '- current: 4.0.0\n- wanted: 4.0.0\n- latest: 6.1.0'
      }
    ])
  })

  it('reads a workspace array and a pnpm prefix', () => {
    const text = `{
      "left-pad": [
        { "current": "1.2.0", "wanted": "1.2.1", "latest": "2.0.0" },
        { "current": "1.0.0", "wanted": "1.0.1", "latest": "2.1.0" },
        { "current": "1.4.0", "wanted": "1.4.2", "latest": "1.5.0" }
      ]
    }`
    expect(parseNpmOutdated(text)).toEqual([
      {
        key: 'npm:left-pad@major2',
        severity: 'info',
        title: 'left-pad 1.2.0 → 2.0.0',
        body: '- current: 1.2.0\n- wanted: 1.2.1\n- latest: 2.0.0'
      }
    ])
    expect(
      keysOf(parseNpmOutdated('{"foo":{"current":"1.0.0","latest":"3.2.0"}}', 'pnpm'))
    ).toEqual(['pnpm:foo@major3'])
  })
})

describe('parsePipOutdated', () => {
  const text = `[
    { "name": "requests", "version": "2.31.0", "latest_version": "2.32.3" },
    { "name": "flask", "version": "2.3.0", "latest_version": "3.0.2" },
    { "name": "toml", "version": "0.3.1", "latest_version": "0.4.0" }
  ]`

  it('reports a major bump, including a 0.x minor bump', () => {
    expect(parsePipOutdated(text)).toEqual([
      {
        key: 'pip:flask@major3',
        severity: 'info',
        title: 'flask 2.3.0 → 3.0.2',
        body: '- current: 2.3.0\n- latest: 3.0.2'
      },
      {
        key: 'pip:toml@major0.4',
        severity: 'info',
        title: 'toml 0.3.1 → 0.4.0',
        body: '- current: 0.3.1\n- latest: 0.4.0'
      }
    ])
    expect(keysOf(parsePipOutdated(text, 'uv'))).toEqual(['uv:flask@major3', 'uv:toml@major0.4'])
  })
})

describe('majorsBehind', () => {
  it('compares majors, and minors while both are 0', () => {
    expect(majorsBehind('1.2.3', '2.0.0')).toBe(true)
    expect(majorsBehind('0.3.1', '0.4.0')).toBe(true)
    expect(majorsBehind('0.3.1', '0.3.9')).toBe(false)
    expect(majorsBehind('^1.0.0', 'v3.1')).toBe(true)
    expect(majorsBehind('', '2.0.0')).toBe(false)
  })
})

describe('invalid input', () => {
  const parsers = [
    parseNpmAudit,
    parsePnpmAudit,
    parseYarnAudit,
    parsePipAudit,
    parseCargoAudit,
    parseGovulncheck,
    parseNpmOutdated,
    parsePipOutdated
  ]

  it('returns [] for empty text and invalid JSON', () => {
    for (const parse of parsers) {
      expect(parse('')).toEqual([])
      expect(parse('   ')).toEqual([])
      expect(parse('{')).toEqual([])
      expect(parse('null')).toEqual([])
    }
  })
})
