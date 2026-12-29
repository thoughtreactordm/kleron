/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('fs')
const path = require('path')

const PROJECT_DIR = path.join(__dirname, '..')

function verifyBuildOutputFresh() {
  const requiredOutputs = [
    'main/index.js',
    'preload/index.js',
    'preload/browserTab.js',
    'renderer/index.html'
  ]
  const outputFiles = requiredOutputs.map((rel) => path.join(PROJECT_DIR, 'out', rel))

  const missing = outputFiles.filter((file) => !fs.existsSync(file))
  if (missing.length > 0) {
    const missingRels = missing.map((file) => path.relative(PROJECT_DIR, file))
    throw new Error(
      `Missing build output(s): ${missingRels.join(', ')}. Run \`npm run build\` first.`
    )
  }

  let oldestBuiltAt = Infinity
  let oldestOutFile = ''
  for (const file of outputFiles) {
    const stat = fs.statSync(file)
    if (stat.mtimeMs < oldestBuiltAt) {
      oldestBuiltAt = stat.mtimeMs
      oldestOutFile = file
    }
  }

  let newestAt = -Infinity
  let newestFile = ''
  const consider = (file) => {
    const stat = fs.statSync(file)
    if (stat.mtimeMs > newestAt) {
      newestAt = stat.mtimeMs
      newestFile = file
    }
  }

  const configFiles = [
    'electron.vite.config.ts',
    'scripts/nuxtUiOptions.ts',
    'scripts/viteIconSubset.ts',
    'scripts/viteJsonSchemaMarkdownShim.ts'
  ]
  for (const rel of configFiles) {
    const file = path.join(PROJECT_DIR, rel)
    if (fs.existsSync(file)) {
      consider(file)
    }
  }

  const skipDirs = new Set(['__tests__', 'fixtures', '__fixtures__', 'node_modules'])
  const testFilePattern = /\.(test|spec)\.[^.]+$/
  const generatedTypeFiles = new Set([
    'src/renderer/components.d.ts',
    'src/renderer/auto-imports.d.ts'
  ])

  const walkDir = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) {
          continue
        }
        walkDir(full)
      } else if (entry.isFile()) {
        if (testFilePattern.test(entry.name)) {
          continue
        }
        const relPath = path.relative(PROJECT_DIR, full).split(path.sep).join('/')
        if (generatedTypeFiles.has(relPath)) {
          continue
        }
        consider(full)
      }
    }
  }

  const srcDir = path.join(PROJECT_DIR, 'src')
  if (fs.existsSync(srcDir)) {
    walkDir(srcDir)
  }

  if (newestAt > oldestBuiltAt) {
    throw new Error(
      `${path.relative(PROJECT_DIR, newestFile)} is newer than the last vite build (${path.relative(PROJECT_DIR, oldestOutFile)}). Run \`npm run build\` first — electron-builder packs whatever out/ already holds.`
    )
  }
}

module.exports = async function beforePack() {
  verifyBuildOutputFresh()
}
