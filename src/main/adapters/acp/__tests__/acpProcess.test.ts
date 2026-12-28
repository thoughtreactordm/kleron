// @vitest-environment node
import { expect, it } from 'vitest'
import { spawnAcpProcess } from '../acpProcess'

it('keeps a last stderr line that has no newline, redacted', async () => {
  const lines: string[] = []
  const proc = spawnAcpProcess({
    command: process.execPath,
    args: ['-e', "process.stderr.write('starting\\nfatal: bad key s3cr3t-value')"],
    cwd: process.cwd(),
    secrets: ['s3cr3t-value'],
    onStderrLine: (line) => lines.push(line)
  })
  await proc.exited
  await expect.poll(() => lines).toEqual(['starting', 'fatal: bad key <redacted>'])
  expect(proc.stderrTail()).toEqual(lines)
})
