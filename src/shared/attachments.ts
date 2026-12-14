// =============================================================================
// Chat attachments: which files the composer accepts, and a check that a file's
// bytes are what its name claims. Drop, paste and the attach picker all go
// through here, so one table decides what can be attached.
// =============================================================================

export type AttachmentCategory = 'text' | 'image' | 'document'

export interface AttachmentKind {
  category: AttachmentCategory
  /** MIME the agent is told, from the name and confirmed by the bytes. */
  mime: string
}

// prettier-ignore
const TEXT_EXTENSIONS = [
  'txt', 'md', 'log', 'json', 'yaml', 'yml', 'xml', 'html', 'htm', 'css', 'scss', 'less',
  'js', 'jsx', 'ts', 'tsx', 'vue', 'svelte', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c',
  'cpp', 'h', 'hpp', 'cs', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'bat', 'cmd', 'toml', 'ini',
  'cfg', 'env', 'conf', 'csv', 'tsv', 'sql', 'graphql', 'gql', 'r', 'jl', 'lua', 'php',
  'swift', 'dart', 'zig'
]

/** Extensionless or dot-named text files people attach by name. Lowercase. */
// prettier-ignore
const TEXT_FILENAMES = new Set([
  'dockerfile', 'containerfile', 'makefile', 'gemfile', 'rakefile', 'procfile', 'justfile',
  'license', 'readme', 'changelog', '.gitignore', '.gitattributes', '.dockerignore',
  '.editorconfig', '.npmrc', '.nvmrc', '.prettierrc', '.eslintrc', '.babelrc'
])

const IMAGE_MIMES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  svg: 'image/svg+xml'
}

const DOCUMENT_MIMES: Record<string, string> = { pdf: 'application/pdf' }

export const ATTACHMENT_MAX_BYTES: Record<AttachmentCategory, number> = {
  text: 512 * 1024,
  image: 10 * 1024 * 1024,
  document: 10 * 1024 * 1024
}

/** How many leading bytes {@link verifyAttachmentBytes} wants to see. */
export const ATTACHMENT_SNIFF_BYTES = 8192

/** The `accept` filter for the OS file picker: every extension we take. */
export const ATTACHMENT_PICKER_ACCEPT = [
  ...TEXT_EXTENSIONS,
  ...Object.keys(IMAGE_MIMES),
  ...Object.keys(DOCUMENT_MIMES)
]
  .map((ext) => `.${ext}`)
  .join(',')

/** One line naming what the composer takes, for rejection toasts. */
export const ATTACHMENT_SUPPORTED_HINT =
  'Supported: text and code, PNG, JPEG, GIF, WebP, BMP, SVG, PDF'

/** What a file name says it is, or null when the composer doesn't take it. */
export function classifyAttachment(name: string): AttachmentKind | null {
  const base = (name.split(/[\\/]/).pop() ?? name).toLowerCase()
  if (TEXT_FILENAMES.has(base) || base === '.env' || base.startsWith('.env.')) {
    return { category: 'text', mime: 'text/plain' }
  }
  const dot = base.lastIndexOf('.')
  if (dot <= 0) return null
  const ext = base.slice(dot + 1)
  if (IMAGE_MIMES[ext]) return { category: 'image', mime: IMAGE_MIMES[ext] }
  if (DOCUMENT_MIMES[ext]) return { category: 'document', mime: DOCUMENT_MIMES[ext] }
  if (TEXT_EXTENSIONS.includes(ext)) return { category: 'text', mime: 'text/plain' }
  return null
}

/** The kind for a clipboard image MIME, or null for one we don't take (TIFF, HEIC). */
export function classifyImageMime(mime: string): AttachmentKind | null {
  const known = Object.values(IMAGE_MIMES).includes(mime)
  return known ? { category: 'image', mime } : null
}

export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be'

export interface AttachmentAccepted {
  ok: true
  kind: AttachmentKind
  /** Set for text (and SVG): how to decode the whole file. */
  encoding?: TextEncoding
}

export type AttachmentVerdict = AttachmentAccepted | { ok: false; reason: string }

function startsWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  return sig.every((b, i) => bytes[offset + i] === b)
}

const ASCII = (s: string): number[] => [...s].map((c) => c.charCodeAt(0))

/** Magic numbers for the binary types, keyed by MIME. */
const SIGNATURES: Record<string, (bytes: Uint8Array) => boolean> = {
  'image/png': (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  'image/gif': (b) => startsWith(b, ASCII('GIF87a')) || startsWith(b, ASCII('GIF89a')),
  'image/webp': (b) => startsWith(b, ASCII('RIFF')) && startsWith(b, ASCII('WEBP'), 8),
  'image/bmp': (b) => startsWith(b, ASCII('BM')),
  // Readers accept junk before the header within the first 1 KB, so do we.
  'application/pdf': (b) => {
    const pdf = ASCII('%PDF-')
    const end = Math.min(b.length - pdf.length, 1024)
    for (let i = 0; i <= end; i++) if (startsWith(b, pdf, i)) return true
    return false
  }
}

/** Decode the head as text, or null when it is binary. */
function decodeHead(head: Uint8Array): { text: string; encoding: TextEncoding } | null {
  // A UTF-16 BOM (PowerShell's default output) is text despite its NUL bytes.
  const encoding: TextEncoding = startsWith(head, [0xff, 0xfe])
    ? 'utf-16le'
    : startsWith(head, [0xfe, 0xff])
      ? 'utf-16be'
      : 'utf-8'
  if (encoding === 'utf-8' && head.includes(0)) return null
  try {
    // `stream` keeps a multi-byte character cut off at the end of the head from
    // reading as invalid.
    const text = new TextDecoder(encoding, { fatal: true }).decode(head, { stream: true })
    return { text, encoding }
  } catch {
    return null
  }
}

/**
 * Check a file's first bytes ({@link ATTACHMENT_SNIFF_BYTES}) against the kind
 * its name claims. Binary types must carry their magic number; text must decode
 * cleanly, so a renamed binary is caught before it lands in a prompt.
 */
export function verifyAttachmentBytes(kind: AttachmentKind, head: Uint8Array): AttachmentVerdict {
  if (kind.category === 'text' || kind.mime === 'image/svg+xml') {
    const decoded = decodeHead(head)
    if (!decoded) return { ok: false, reason: 'It contains binary data, not text.' }
    if (kind.mime === 'image/svg+xml' && !/<svg[\s>]/i.test(decoded.text)) {
      return { ok: false, reason: 'It has no <svg> element.' }
    }
    return { ok: true, kind, encoding: decoded.encoding }
  }
  const matches = SIGNATURES[kind.mime]
  if (!matches?.(head)) {
    const label =
      kind.category === 'document' ? 'PDF' : kind.mime.replace('image/', '').toUpperCase()
    return { ok: false, reason: `Its contents are not a valid ${label} file.` }
  }
  return { ok: true, kind }
}
