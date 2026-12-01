import { describe, expect, it } from 'vitest'
import { redactAcpStderr as redactKiroStderr } from '../../acp/acpProcess'

describe('redactKiroStderr', () => {
  it('keeps ordinary log lines', () => {
    const line =
      '[INFO] kas.server.starting {"product":"KAS (Kiro Agent Server)","version":"0.66.22"}'
    expect(redactKiroStderr(line)).toBe(line)
  })

  it('strips URLs, tokens, credentials, env assignments and emails', () => {
    const out = redactKiroStderr(
      'mcp http://127.0.0.1:4100/mcp/abc123 jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig ' +
        'access_token=s3cr3t "apiKey": "k-123" AWS_SECRET_ACCESS_KEY=xyz user me@corp.dev'
    )
    expect(out).not.toMatch(/127\.0\.0\.1|eyJhbG|s3cr3t|k-123|xyz|me@corp/)
    expect(out).toContain('<url>')
    expect(out).toContain('<jwt>')
    expect(out).toContain('<email>')
  })

  it('leaves the word "token" alone without a value', () => {
    expect(redactKiroStderr('[INFO] token refresh succeeded')).toBe(
      '[INFO] token refresh succeeded'
    )
    expect(redactKiroStderr('Authorization: Bearer abc.def')).not.toContain('abc.def')
  })
})
