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
        ['legacy 14px emphasis', /text-sm[^"'\n]*font-(?:medium|semibold)/g],
        ['micro monospace', /(?:type-micro[^"'\n]*font-mono|font-mono[^"'\n]*type-micro)/g],
        ['micro badge', /<UBadge\b[^>]*\btype-micro\b[^>]*>/g]
      )
    }

    for (const [label, pattern] of checks) {
      for (const match of source.matchAll(pattern)) {
        const line = source.slice(0, match.index).split('\n').length
        findings.push(`${relative(root, path)}:${line} ${label}: ${match[0]}`)
      }
    }

    // Raw font sizes under 12px in a component's <style> block bypass the
    // type scale; `type-micro` is the one sanctioned size below `text-xs`.
    // rem resolves against a 16px root; em and var() are relative and pass.
    if (extname(entry.name) === '.vue') {
      for (const block of source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
        const offset = block.index + block[0].indexOf('>') + 1
        for (const match of block[1].matchAll(/font-size:\s*([\d.]+)(px|rem)\b/g)) {
          const px = Number(match[1]) * (match[2] === 'rem' ? 16 : 1)
          if (px >= 12) continue
          const line = source.slice(0, offset + match.index).split('\n').length
          findings.push(`${relative(root, path)}:${line} raw font size under 12px: ${match[0]}`)
        }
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
