/**
 * Copies icon.png to build/ where electron-builder auto-discovers it.
 * electron-builder handles ICO conversion internally for Windows.
 *
 * Usage: node scripts/generate-icons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'fs'

mkdirSync('build', { recursive: true })

const src = 'resources/icon.png'
const png = readFileSync(src)

writeFileSync('build/icon.png', png)
console.log('✓ build/icon.png')
