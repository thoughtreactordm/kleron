/**
 * Generates platform-specific icon assets from resources/icon.png.
 * Output goes to build/ where electron-builder auto-discovers them.
 *
 * Usage: node scripts/generate-icons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import pngToIco from 'png-to-ico'

mkdirSync('build', { recursive: true })

const src = 'resources/icon.png'
const png = readFileSync(src)

// Linux — electron-builder picks up build/icon.png directly
writeFileSync('build/icon.png', png)
console.log('✓ build/icon.png')

// Windows — electron-builder requires build/icon.ico
const ico = await pngToIco([src])
writeFileSync('build/icon.ico', ico)
console.log('✓ build/icon.ico')
