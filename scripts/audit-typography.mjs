import { readFile, readdir } from 'node:fs/promises'
import { extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../src/renderer/src/', import.meta.url))
const findings = []

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      await scan(path)
      continue
    }
    if (!['.vue', '.css'].includes(extname(entry.name))) continue

    const source = await readFile(path, 'utf8')
    const checks = [['arbitrary font size', /text-\[[^\]]+\]/g]]
    if (extname(entry.name) === '.vue') {
      checks.push(
        [
          'legacy section label',
          /text-(?:xs|\[[^\]]+\])[^"'\n]*(?:uppercase[^"'\n]*tracking-|tracking-[^"'\n]*uppercase)/g
        ],
        ['legacy 14px emphasis', /text-sm[^"'\n]*font-(?:medium|semibold)/g]
      )
    }

    for (const [label, pattern] of checks) {
      for (const match of source.matchAll(pattern)) {
        const line = source.slice(0, match.index).split('\n').length
        findings.push(`${relative(root, path)}:${line} ${label}: ${match[0]}`)
      }
    }
  }
}

await scan(root)

if (findings.length > 0) {
  console.error('Unstandardized application typography found:')
  console.error(findings.join('\n'))
  process.exitCode = 1
} else {
  console.log('Typography audit passed.')
}
