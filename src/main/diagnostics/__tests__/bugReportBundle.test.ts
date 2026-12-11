import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildBugReportAgentPrompt,
  buildGitHubIssueUrl,
  DEFAULT_BUG_REPORT_REPO,
  formatBugReportMarkdown,
  normalizeBugReportRepo
} from '@shared/bugReport'
import { DiagnosticsLog } from '../DiagnosticsLog'
import { buildBugReportBundle, scrubBugReportText } from '../bugReportBundle'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-bugreport-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('scrubBugReportText', () => {
  it('replaces workspace paths before home directory paths across POSIX, Windows, JSON, and URL forms', () => {
    const homeDir = '/home/alice'
    const workspace = '/home/alice/Projects/My App'
    const input = [
      `Opening ${workspace}/src/main.ts`,
      `URL file://${workspace.replace(' ', '%20')}/README.md`,
      `Config at ${homeDir}/.config/kleron/settings.json`
    ].join('\n')

    const res = scrubBugReportText(input, { homeDir, workspacePaths: [workspace] })

    expect(res.text).toContain('Opening <workspace>/src/main.ts')
    expect(res.text).toContain('URL file://<workspace>/README.md')
    expect(res.text).toContain('Config at <home>/.config/kleron/settings.json')
    expect(res.text).not.toContain('alice')
    expect(res.text).not.toContain('My App')
    expect(res.redactionCount).toBe(3)
  })

  it('scrubs Windows paths including JSON-escaped double backslashes', () => {
    const homeDir = 'C:\\Users\\Alice'
    const workspace = 'C:\\Users\\Alice\\Dev\\kleron'
    const jsonLine = JSON.stringify({
      file: `${workspace}\\src\\index.ts`,
      cfg: `${homeDir}\\AppData\\Roaming\\Kleron`
    })

    const res = scrubBugReportText(jsonLine, { homeDir, workspacePaths: [workspace] })

    expect(res.text).not.toContain('Alice')
    expect(res.text).toContain('<workspace>')
    expect(res.text).toContain('<home>')
    expect(res.redactionCount).toBe(2)
  })

  it('redacts API keys, Authorization headers, Bearer tokens, and JWTs', () => {
    const jwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
    const input = [
      'Authorization: Bearer super_secret_token_value_12345',
      'token=Bearer another_token_value_67890',
      `jwt=${jwt}`,
      'anthropic=sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456',
      'openai=sk-proj-abcdefghijklmnopqrstuvwxyz123456',
      'gh1=ghp_1234567890abcdefghijklmnopqrstuv',
      'gh2=gho_1234567890abcdefghijklmnopqrstuv',
      'google=AIzaSyD-1234567890abcdefghijklmnopqrstuv',
      'slack=xoxb-1234567890-abcdef123456',
      'aws=AKIAIOSFODNN7EXAMPLE'
    ].join('\n')

    const res = scrubBugReportText(input, { homeDir: '' })

    expect(res.text).not.toContain('super_secret_token_value_12345')
    expect(res.text).not.toContain('another_token_value_67890')
    expect(res.text).not.toContain(jwt)
    expect(res.text).not.toContain('sk-ant-api03-')
    expect(res.text).not.toContain('sk-proj-')
    expect(res.text).not.toContain('ghp_')
    expect(res.text).not.toContain('gho_')
    expect(res.text).not.toContain('AIzaSyD')
    expect(res.text).not.toContain('xoxb-')
    expect(res.text).not.toContain('AKIAIOSFODNN7EXAMPLE')
    expect(res.text).toContain('[REDACTED_AUTH]')
    expect(res.text).toContain('Bearer [REDACTED_TOKEN]')
    expect(res.text).toContain('[REDACTED_JWT]')
    expect(res.text).toContain('[REDACTED_KEY]')
    expect(res.redactionCount).toBe(10)
  })

  it('redacts emails without corrupting scoped npm packages or versioned identifiers', () => {
    const input = 'Contact alice.dev+bug@example.co.uk about @nuxt/ui and pkg@1.2.3'
    const res = scrubBugReportText(input, { homeDir: '' })

    expect(res.text).toBe('Contact [REDACTED_EMAIL] about @nuxt/ui and pkg@1.2.3')
    expect(res.redactionCount).toBe(1)
  })

  it('redacts local/private IPv4 addresses while leaving public IPs and semver untouched', () => {
    const input = [
      'loopback=127.0.0.1',
      'lan1=10.0.0.42',
      'lan2=192.168.1.105',
      'lan3=172.16.4.8',
      'link=169.254.10.20',
      'tailscale=100.64.12.34',
      'public=8.8.8.8',
      'version=10.0.1',
      'invalid=192.168.999.1'
    ].join(' ')

    const res = scrubBugReportText(input, { homeDir: '' })

    expect(res.text).toContain('loopback=[REDACTED_IP]')
    expect(res.text).toContain('lan1=[REDACTED_IP]')
    expect(res.text).toContain('lan2=[REDACTED_IP]')
    expect(res.text).toContain('lan3=[REDACTED_IP]')
    expect(res.text).toContain('link=[REDACTED_IP]')
    expect(res.text).toContain('tailscale=[REDACTED_IP]')
    expect(res.text).toContain('public=8.8.8.8')
    expect(res.text).toContain('version=10.0.1')
    expect(res.text).toContain('invalid=192.168.999.1')
    expect(res.redactionCount).toBe(6)
  })
})

describe('buildBugReportBundle', () => {
  it('captures and scrubs tail entries from a disabled DiagnosticsLog (packaged auto mode)', () => {
    const file = path.join(dir, 'logs', 'diagnostics.jsonl')
    const log = new DiagnosticsLog({ filePath: file, enabled: false })

    for (let i = 1; i <= 5; i++) {
      log.record({
        src: 'renderer',
        level: i === 5 ? 'error' : 'info',
        tag: 'test:event',
        msg: `entry ${i} at /home/alice/repo/file.ts from alice@example.com`
      })
    }

    const bundle = buildBugReportBundle({
      log,
      appVersion: '0.29.0-beta.3',
      electronVersion: '45.0.0',
      platform: 'linux',
      arch: 'x64',
      experienceMode: 'advanced',
      activePanel: 'editor',
      homeDir: '/home/alice',
      workspacePaths: ['/home/alice/repo'],
      tailLines: 3,
      id: 'bundle-1',
      capturedAt: '2026-12-11T12:00:00.000Z',
      error: {
        title: 'Failed to open /home/alice/repo/secret.ts',
        description: 'Token ghp_1234567890abcdefghijklmnopqrstuv rejected on 127.0.0.1',
        stack: 'Error: boom\n    at /home/alice/repo/src/app.ts:42:5'
      }
    })

    // Never touched disk even though the bundle captured entries.
    expect(fs.existsSync(file)).toBe(false)

    // Only the last 3 entries were included.
    const lines = bundle.diagnosticsTail.split('\n').filter(Boolean)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('entry 3')
    expect(lines[2]).toContain('entry 5')

    // All sensitive strings scrubbed across both logs and error context.
    expect(bundle.diagnosticsTail).not.toContain('alice')
    expect(bundle.diagnosticsTail).toContain('<workspace>/file.ts')
    expect(bundle.diagnosticsTail).toContain('[REDACTED_EMAIL]')
    expect(bundle.error?.title).toBe('Failed to open <workspace>/secret.ts')
    expect(bundle.error?.description).toBe('Token [REDACTED_KEY] rejected on [REDACTED_IP]')
    expect(bundle.error?.stack).toContain('<workspace>/src/app.ts:42:5')

    // 3 lines * (workspace + email) = 6, plus title (1) + description (2) + stack (1) = 10.
    expect(bundle.redactionCount).toBe(10)
    expect(bundle.activePanel).toBe('editor')
    expect(bundle.id).toBe('bundle-1')
  })
})

describe('shared bug report helpers', () => {
  const sampleBundle = {
    id: 'b-1',
    capturedAt: '2026-12-11T12:00:00.000Z',
    appVersion: '0.29.0-beta.3',
    electronVersion: '45.0.0',
    platform: 'linux' as NodeJS.Platform,
    arch: 'x64',
    experienceMode: 'advanced',
    activePanel: 'chat',
    error: { title: 'Chat stream failed', description: 'Unexpected EOF' },
    diagnosticsTail: '{"level":"error","msg":"eof"}',
    redactionCount: 2
  }

  it('normalizes repo slugs and falls back to default on invalid input', () => {
    expect(normalizeBugReportRepo('org/repo')).toBe('org/repo')
    expect(normalizeBugReportRepo('https://github.com/org/repo.git')).toBe('org/repo')
    expect(normalizeBugReportRepo('')).toBe(DEFAULT_BUG_REPORT_REPO)
    expect(normalizeBugReportRepo('not a repo')).toBe(DEFAULT_BUG_REPORT_REPO)
  })

  it('formats markdown report and GitHub issue URL, truncating oversized tails cleanly', () => {
    const md = formatBugReportMarkdown({ bundle: sampleBundle, userNote: 'Clicked send.' })
    expect(md).toContain('Clicked send.')
    expect(md).toContain('Chat stream failed')
    expect(md).toContain('2 redactions applied')

    const shortRes = buildGitHubIssueUrl('thoughtreactordm/kleron', {
      bundle: sampleBundle,
      userNote: 'Clicked send.'
    })
    expect(shortRes.truncated).toBe(false)
    expect(shortRes.url).toContain('https://github.com/thoughtreactordm/kleron/issues/new?')
    expect(shortRes.url).toContain('labels=bug')

    const hugeTail = Array.from(
      { length: 200 },
      (_, i) => `{"i":${i},"msg":"${'x'.repeat(80)}"}`
    ).join('\n')
    const longRes = buildGitHubIssueUrl(
      'thoughtreactordm/kleron',
      { bundle: { ...sampleBundle, diagnosticsTail: hugeTail } },
      2500
    )
    expect(longRes.truncated).toBe(true)
    expect(longRes.url.length).toBeLessThanOrEqual(2500)
  })

  it('builds an agent prompt requiring user approval before running gh issue create', () => {
    const prompt = buildBugReportAgentPrompt('thoughtreactordm/kleron', {
      bundle: sampleBundle,
      userNote: 'Happened on reconnect'
    })
    expect(prompt).toContain('gh issue create --repo thoughtreactordm/kleron')
    expect(prompt).toContain('Wait for the user')
    expect(prompt).toContain('Happened on reconnect')
  })
})
