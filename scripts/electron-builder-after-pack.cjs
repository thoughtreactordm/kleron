/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/explicit-function-return-type */
const fs = require('fs')
const path = require('path')

function chmodNodePtySpawnHelpers(rootDir) {
  const stack = [rootDir]

  while (stack.length > 0) {
    const dir = stack.pop()
    let entries

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
        continue
      }

      if (entry.name !== 'spawn-helper' || !fullPath.includes(`${path.sep}node-pty${path.sep}`)) {
        continue
      }

      fs.chmodSync(fullPath, 0o755)
    }
  }
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  chmodNodePtySpawnHelpers(context.appOutDir)
}
