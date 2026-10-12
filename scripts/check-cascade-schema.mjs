// Plain JS: there are no return types to declare.
/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// WS21-32: Kleron speaks Antigravity's private Cascade API as plain JSON, with
// field names learned by probing. This checks every RPC, field and enum value
// Kleron relies on against the schema compiled into the installed language
// server, so a rename or renumber shows up here instead of in a failed turn.
//
// The language server is a Go binary, and Go embeds each .proto file's
// FileDescriptorProto as raw bytes. Those are carved out and decoded below
// (the approach of the original cascade spike's extract_protos.py).
//
//   npm run check:cascade-schema             compare against the pinned manifest
//   npm run check:cascade-schema -- --update  re-pin from the installed build
//   --binary <path>                          use a specific language_server binary
//
// `uses` in cascadeSchema.json is edited by hand: add a path when Kleron starts
// reading or sending a field, then run --update. `pinned` is generated.

const MANIFEST = fileURLToPath(
  new URL('../src/main/adapters/antigravity/cascadeSchema.json', import.meta.url)
)
const SERVICE = '.exa.language_server_pb.LanguageServerService'

// ---- protobuf wire format ----------------------------------------------------

function readVarint(buf, i) {
  let result = 0
  let mul = 1
  for (let n = 0; n < 10; n++) {
    if (i >= buf.length) return null
    const b = buf[i++]
    result += (b & 0x7f) * mul
    if (!(b & 0x80)) return [result, i]
    mul *= 128
  }
  return null
}

/** Every field in buf[start, end), or throws when the bytes are not a message. */
function fields(buf, start = 0, end = buf.length) {
  const out = []
  let i = start
  while (i < end) {
    const tag = readVarint(buf, i)
    if (!tag || tag[0] === 0) throw new Error('bad tag')
    const field = Math.floor(tag[0] / 8)
    const wire = tag[0] % 8
    i = tag[1]
    if (wire === 0) {
      const v = readVarint(buf, i)
      if (!v) throw new Error('bad varint')
      out.push({ field, wire, value: v[0] })
      i = v[1]
    } else if (wire === 2) {
      const len = readVarint(buf, i)
      if (!len || len[1] + len[0] > end) throw new Error('bad length')
      out.push({ field, wire, start: len[1], end: len[1] + len[0] })
      i = len[1] + len[0]
    } else if (wire === 1) {
      i += 8
    } else if (wire === 5) {
      i += 4
    } else {
      throw new Error(`wire type ${wire}`)
    }
  }
  if (i !== end) throw new Error('overrun')
  return out
}

const text = (buf, f) => buf.toString('utf8', f.start, f.end)
/** Enum numbers are int32: a negative one arrives as a 10-byte varint. */
const int32 = (v) => (v >= 2 ** 31 ? v - 2 ** 64 : v)

function decodeEnum(buf, f) {
  const e = { name: '', values: {} }
  for (const x of fields(buf, f.start, f.end)) {
    if (x.field === 1) e.name = text(buf, x)
    if (x.field === 2) {
      let name = ''
      let number = 0
      for (const v of fields(buf, x.start, x.end)) {
        if (v.field === 1) name = text(buf, v)
        if (v.field === 2) number = int32(v.value)
      }
      e.values[name] = number
    }
  }
  return e
}

function decodeMessage(buf, f) {
  const m = { name: '', fields: [], nested: [], enums: [] }
  for (const x of fields(buf, f.start, f.end)) {
    if (x.field === 1) m.name = text(buf, x)
    else if (x.field === 2) {
      const fd = { name: '', number: 0, label: 1, type: 0, typeName: '', jsonName: '' }
      for (const y of fields(buf, x.start, x.end)) {
        if (y.field === 1) fd.name = text(buf, y)
        else if (y.field === 3) fd.number = y.value
        else if (y.field === 4) fd.label = y.value
        else if (y.field === 5) fd.type = y.value
        else if (y.field === 6) fd.typeName = text(buf, y)
        else if (y.field === 10) fd.jsonName = text(buf, y)
      }
      m.fields.push(fd)
    } else if (x.field === 3) m.nested.push(decodeMessage(buf, x))
    else if (x.field === 4) m.enums.push(decodeEnum(buf, x))
  }
  return m
}

function decodeFile(buf, start, end) {
  const file = { name: '', pkg: '', messages: [], enums: [], services: [] }
  for (const x of fields(buf, start, end)) {
    if (x.field === 1) file.name = text(buf, x)
    else if (x.field === 2) file.pkg = text(buf, x)
    else if (x.field === 4) file.messages.push(decodeMessage(buf, x))
    else if (x.field === 5) file.enums.push(decodeEnum(buf, x))
    else if (x.field === 6) {
      const svc = { name: '', methods: [] }
      for (const y of fields(buf, x.start, x.end)) {
        if (y.field === 1) svc.name = text(buf, y)
        if (y.field === 2) {
          const md = { name: '', input: '', output: '', serverStreaming: false }
          for (const z of fields(buf, y.start, y.end)) {
            if (z.field === 1) md.name = text(buf, z)
            if (z.field === 2) md.input = text(buf, z)
            if (z.field === 3) md.output = text(buf, z)
            if (z.field === 6) md.serverStreaming = z.value === 1
          }
          svc.methods.push(md)
        }
      }
      file.services.push(svc)
    }
  }
  return file
}

// FileDescriptorProto top-level field -> wire types it may use.
const FILE_FIELDS = {
  1: [2],
  2: [2],
  3: [2],
  4: [2],
  5: [2],
  6: [2],
  7: [2],
  8: [2],
  9: [2],
  10: [0, 2],
  11: [0, 2],
  12: [2],
  13: [0],
  14: [0]
}

/** Field boundaries walking FileDescriptorProto fields from `start`. */
function fileEnds(buf, start) {
  const ends = []
  let i = start
  let sawName = false
  const stop = Math.min(buf.length, start + 4 * 1024 * 1024)
  while (i < stop) {
    const tag = readVarint(buf, i)
    if (!tag || tag[0] === 0) break
    const field = Math.floor(tag[0] / 8)
    const wire = tag[0] % 8
    if (!FILE_FIELDS[field]?.includes(wire)) break
    if (field === 1) {
      if (sawName) break // the next descriptor starts here
      sawName = true
    }
    const v = readVarint(buf, tag[1])
    if (!v) break
    const next = wire === 2 ? v[1] + v[0] : v[1]
    if (next > stop) break
    i = next
    ends.push(i)
  }
  return ends
}

/** Every descriptor embedded in the binary, keeping the richest copy of each. */
function extractFiles(buf) {
  const files = new Map()
  const marker = Buffer.from('.proto')
  for (let at = buf.indexOf(marker); at !== -1; at = buf.indexOf(marker, at + 1)) {
    const nameEnd = at + marker.length
    for (let len = 7; len < 128; len++) {
      const nameStart = nameEnd - len
      if (nameStart < 2) break
      if (buf[nameStart - 1] !== len || buf[nameStart - 2] !== 0x0a) continue
      if (!/^[A-Za-z0-9_./-]+$/.test(buf.toString('latin1', nameStart, nameEnd))) break
      const start = nameStart - 2
      for (const end of fileEnds(buf, start).reverse()) {
        try {
          const file = decodeFile(buf, start, end)
          if (!file.name.endsWith('.proto')) continue
          const prior = files.get(file.name)
          if (!prior || prior.bytes < end - start)
            files.set(file.name, { ...file, bytes: end - start })
          break
        } catch {
          // a shorter slice may still parse
        }
      }
      break
    }
  }
  return [...files.values()]
}

// ---- schema index --------------------------------------------------------------

const SCALARS = {
  1: 'double',
  2: 'float',
  3: 'int64',
  4: 'uint64',
  5: 'int32',
  6: 'fixed64',
  7: 'fixed32',
  8: 'bool',
  9: 'string',
  10: 'group',
  12: 'bytes',
  13: 'uint32',
  15: 'sfixed32',
  16: 'sfixed64',
  17: 'sint32',
  18: 'sint64'
}

function indexSchema(files) {
  const messages = new Map()
  const enums = new Map()
  const methods = new Map()
  const addMessage = (prefix, m) => {
    const full = `${prefix}.${m.name}`
    messages.set(full, m)
    for (const n of m.nested) addMessage(full, n)
    for (const e of m.enums) enums.set(`${full}.${e.name}`, e)
  }
  for (const file of files) {
    const prefix = file.pkg ? `.${file.pkg}` : ''
    for (const m of file.messages) addMessage(prefix, m)
    for (const e of file.enums) enums.set(`${prefix}.${e.name}`, e)
    for (const svc of file.services) {
      if (`${prefix}.${svc.name}` !== SERVICE) continue
      for (const md of svc.methods) methods.set(md.name, md)
    }
  }
  return { messages, enums, methods }
}

const typeOf = (fd) =>
  fd.type === 11
    ? `message:${fd.typeName}`
    : fd.type === 14
      ? `enum:${fd.typeName}`
      : SCALARS[fd.type]

/**
 * Walk a dotted camelCase path ("steps[].metadata.toolCall.name") from a
 * message. `[]` marks a repeated field and `{}` a map, which JSON renders as an
 * object keyed by the map key; the walk continues through the entry's value.
 * Returns one segment per hop, or the hop that failed.
 */
function resolvePath(schema, rootType, path) {
  const hops = []
  let current = rootType
  const parts = path.split('.')
  for (let i = 0; i < parts.length; i++) {
    const isMap = parts[i].endsWith('{}')
    const key = parts[i].replace(/(\[\]|\{\})$/, '')
    const m = schema.messages.get(current)
    if (!m)
      return { hops, error: `${current} is not a message, so \`${key}\` cannot be read from it` }
    const fd = m.fields.find((f) => (f.jsonName || f.name) === key || f.name === key)
    if (!fd) return { hops, error: `\`${key}\` is not a field of ${current}`, message: current }
    hops.push({ message: current, key, fd })
    let next = fd
    if (isMap) {
      const value = schema.messages.get(fd.typeName)?.fields.find((f) => f.name === 'value')
      if (fd.type !== 11 || !value) return { hops, error: `${current}.${key} is not a map` }
      hops.push({ message: fd.typeName, key: 'value', fd: value })
      next = value
    }
    if (i < parts.length - 1) {
      if (next.type !== 11)
        return { hops, error: `${current}.${key} is ${typeOf(next)}, not a message` }
      current = next.typeName
    }
  }
  return { hops }
}

// ---- install -------------------------------------------------------------------

function languageServerPath() {
  const flag = process.argv.indexOf('--binary')
  if (flag !== -1) return process.argv[flag + 1]
  if (process.env.ANTIGRAVITY_LS_BINARY) return process.env.ANTIGRAVITY_LS_BINARY
  const candidates =
    process.platform === 'win32'
      ? [
          join(
            process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
            'Programs',
            'Antigravity',
            'resources',
            'bin',
            'language_server.exe'
          )
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Antigravity.app/Contents/Resources/bin/language_server']
        : [
            '/opt/Antigravity/resources/bin/language_server',
            '/usr/share/antigravity/resources/bin/language_server',
            join(homedir(), '.local', 'share', 'antigravity', 'resources', 'bin', 'language_server')
          ]
  return candidates.find((p) => existsSync(p)) ?? candidates[0]
}

/** Same sources as AntigravityServerManager.readInstalledIdeVersion(). */
/**
 * The installed Antigravity version: the app's file version on Windows, the
 * bundle's short version on macOS, and on Linux the `version` in the Electron
 * app's package.json, found from the language server's location
 * (`<root>/resources/bin/language_server` → `<root>/resources/app/package.json`).
 */
function installedVersion(binary) {
  try {
    if (process.platform === 'linux') {
      const pkg = join(dirname(dirname(binary)), 'app', 'package.json')
      if (!existsSync(pkg)) return null
      const version = JSON.parse(readFileSync(pkg, 'utf8')).version
      return typeof version === 'string' && version ? version : null
    }
    if (process.platform === 'win32') {
      const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
      const exe = join(local, 'Programs', 'Antigravity', 'Antigravity.exe')
      if (!existsSync(exe)) return null
      const out = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `(Get-Item -LiteralPath '${exe.split("'").join("''")}').VersionInfo.FileVersion`
        ],
        { encoding: 'utf8' }
      )
      return out.trim().split('.').slice(0, 3).join('.') || null
    }
    if (process.platform === 'darwin') {
      const plist = readFileSync('/Applications/Antigravity.app/Contents/Info.plist', 'utf8')
      return (
        /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1] ??
        null
      )
    }
  } catch {
    // reported as unknown below
  }
  return null
}

// ---- check -----------------------------------------------------------------------

function main() {
  const update = process.argv.includes('--update')
  const binary = languageServerPath()
  if (!existsSync(binary)) {
    console.error(`Antigravity's language server was not found at ${binary}. Pass --binary <path>.`)
    process.exit(2)
  }
  const bytes = readFileSync(binary)
  const schema = indexSchema(extractFiles(bytes))
  if (schema.methods.size === 0) {
    console.error(`No ${SERVICE.slice(1)} schema was found in ${binary}.`)
    process.exit(2)
  }

  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
  const problems = []
  const pinnedRpcs = {}
  const pinnedFields = {}
  const pinnedEnums = {}
  const pinField = (message, key, fd) => {
    pinnedFields[message] ??= {}
    pinnedFields[message][key] = {
      number: fd.number,
      type: typeOf(fd),
      ...(fd.label === 3 ? { repeated: true } : {})
    }
  }

  for (const [rpc, use] of Object.entries(manifest.uses.rpcs)) {
    const md = schema.methods.get(rpc)
    if (!md) {
      problems.push(`RPC ${rpc} no longer exists on ${SERVICE.slice(1)}.`)
      continue
    }
    pinnedRpcs[rpc] = {
      input: md.input,
      output: md.output,
      ...(md.serverStreaming ? { serverStreaming: true } : {})
    }
    for (const side of ['request', 'response']) {
      for (const path of use[side] ?? []) {
        const { hops, error, message } = resolvePath(
          schema,
          side === 'request' ? md.input : md.output,
          path
        )
        for (const h of hops) pinField(h.message, h.key, h.fd)
        if (error) {
          // A field with the pinned number under another name is a rename.
          const key = path.split('.')[hops.length]?.replace(/\[\]$/, '')
          const pinned = message && manifest.pinned?.fields?.[message]?.[key]
          const renamed =
            pinned && schema.messages.get(message)?.fields.find((f) => f.number === pinned.number)
          problems.push(
            `${rpc} ${side} \`${path}\`: ${error}` +
              (renamed
                ? ` (field #${pinned.number} is now \`${renamed.jsonName || renamed.name}\`)`
                : '')
          )
        }
      }
    }
  }

  for (const [where, values] of Object.entries(manifest.uses.enums)) {
    const [rpc, side, path] = where.split(':')
    const md = schema.methods.get(rpc)
    if (!md) continue // already reported above
    const { hops, error } = resolvePath(schema, side === 'request' ? md.input : md.output, path)
    if (error) {
      problems.push(`enum at ${where}: ${error}`)
      continue
    }
    const fd = hops.at(-1).fd
    if (fd.type !== 14) {
      problems.push(`enum at ${where}: the field is ${typeOf(fd)}, not an enum`)
      continue
    }
    const e = schema.enums.get(fd.typeName)
    pinnedEnums[fd.typeName] ??= {}
    for (const value of values) {
      if (!(value in (e?.values ?? {}))) {
        problems.push(`enum ${fd.typeName}: value ${value} no longer exists`)
        continue
      }
      pinnedEnums[fd.typeName][value] = e.values[value]
    }
  }

  const version = installedVersion(binary)
  const sha256 = createHash('sha256').update(bytes).digest('hex')

  if (update) {
    if (problems.length > 0) {
      console.error('Not re-pinning: these uses do not resolve against the installed build.\n')
      for (const p of problems) console.error(`  - ${p}`)
      process.exit(1)
    }
    manifest.pinned = {
      antigravityVersion: version,
      languageServerSha256: sha256,
      rpcs: pinnedRpcs,
      fields: pinnedFields,
      enums: pinnedEnums
    }
    writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`)
    const fieldCount = Object.values(pinnedFields).reduce((n, f) => n + Object.keys(f).length, 0)
    console.log(
      `Pinned ${Object.keys(pinnedRpcs).length} RPCs, ${fieldCount} fields and ` +
        `${Object.keys(pinnedEnums).length} enums from Antigravity ${version ?? '(version unknown)'}.`
    )
    return
  }

  // Compare what resolved today against what was pinned.
  const pinned = manifest.pinned ?? {}
  for (const [rpc, now] of Object.entries(pinnedRpcs)) {
    const was = pinned.rpcs?.[rpc]
    if (!was) problems.push(`RPC ${rpc} is used but not pinned. Run with --update.`)
    else if (
      was.input !== now.input ||
      was.output !== now.output ||
      !!was.serverStreaming !== !!now.serverStreaming
    )
      problems.push(
        `RPC ${rpc} changed shape: pinned ${JSON.stringify(was)}, installed ${JSON.stringify(now)}.`
      )
  }
  for (const [message, byKey] of Object.entries(pinnedFields)) {
    for (const [key, now] of Object.entries(byKey)) {
      const was = pinned.fields?.[message]?.[key]
      if (!was) {
        problems.push(`${message}.${key} is used but not pinned. Run with --update.`)
        continue
      }
      if (was.number !== now.number)
        problems.push(
          `${message}.${key}: field number changed from ${was.number} to ${now.number}.`
        )
      if (was.type !== now.type)
        problems.push(`${message}.${key}: type changed from ${was.type} to ${now.type}.`)
      if (!!was.repeated !== !!now.repeated)
        problems.push(
          `${message}.${key}: ${now.repeated ? 'became repeated' : 'is no longer repeated'}.`
        )
    }
  }
  for (const [name, values] of Object.entries(pinnedEnums)) {
    for (const [value, number] of Object.entries(values)) {
      const was = pinned.enums?.[name]?.[value]
      if (was === undefined)
        problems.push(`${name}.${value} is used but not pinned. Run with --update.`)
      else if (was !== number)
        problems.push(`${name}.${value}: number changed from ${was} to ${number}.`)
    }
  }

  const against = `Antigravity ${version ?? '(version unknown)'}`
  const pinnedFrom = `Antigravity ${pinned.antigravityVersion ?? '(version unknown)'}`
  if (problems.length > 0) {
    console.error(
      `Cascade schema drift: ${against} differs from the manifest pinned on ${pinnedFrom}.\n`
    )
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
  const same = sha256 === pinned.languageServerSha256 ? ' (same language server binary)' : ''
  console.log(`Cascade schema OK: everything Kleron uses matches ${against}${same}.`)
}

main()
