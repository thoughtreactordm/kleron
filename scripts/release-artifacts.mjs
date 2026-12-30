#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JS script, no type annotations */
// Lists a platform's installers for this version, and fails if one is missing or empty:
//   node scripts/release-artifacts.mjs <win|linux> <dir>
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const INSTALLERS = {
  win: ['-setup.exe'],
  linux: ['.AppImage', '_amd64.deb']
}

/** @param {'win' | 'linux'} platform @param {string[]} names @param {string} version */
export function pickInstallers(platform, names, version) {
  const wanted = INSTALLERS[platform]
  if (!wanted) throw new Error(`No installers are defined for "${platform}".`)
  // The version is part of the match, so 0.30.0 never takes a file of 0.30.0-rc.1.
  const files = wanted.map((ending) => names.find((name) => name.endsWith(version + ending)))
  const missing = wanted.filter((_, i) => !files[i])
  if (missing.length > 0) {
    throw new Error(
      `Missing from the ${platform} build: ${missing.map((ending) => `…${version}${ending}`).join(', ')}. ` +
        `Found: ${names.join(', ') || 'nothing'}.`
    )
  }
  return files
}

function main([platform, dir]) {
  if (!platform || !dir) throw new Error('Usage: release-artifacts.mjs <win|linux> <dir>')
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const files = pickInstallers(platform, readdirSync(dir), version).map((name) => join(dir, name))
  const empty = files.filter((file) => statSync(file).size === 0)
  if (empty.length > 0) throw new Error(`Empty: ${empty.join(', ')}`)
  console.log(files.join('\n'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    // GitHub shows this line at the top of the run.
    console.error(`::error::${error.message}`)
    process.exit(1)
  }
}
