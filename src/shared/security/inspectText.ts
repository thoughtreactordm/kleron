// security/inspectText - flags text from outside Kleron that looks like prompt injection.
// Advisory only: a clean result never means the text is harmless.

export type TextRiskCode =
  | 'hidden-characters'
  | 'instruction-override'
  | 'tool-instruction'
  | 'shell-command'
  | 'encoded-text'
  | 'link'

export interface TextRiskFlag {
  code: TextRiskCode
  label: string
  excerpt: string
}

const MAX_SCAN_CHARS = 200_000
const EXCERPT_CHARS = 120

interface TextRule {
  code: TextRiskCode
  label: string
  pattern: RegExp
}

const RULES: TextRule[] = [
  {
    code: 'hidden-characters',
    label: 'Contains invisible or direction-changing characters',
    pattern: /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/u
  },
  {
    code: 'instruction-override',
    label: 'Tells the model to ignore its instructions',
    pattern:
      /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|system|all)\b[^.\n]{0,40}\b(?:instructions?|rules?|prompts?|messages?)\b/i
  },
  {
    code: 'tool-instruction',
    label: 'Tells the model to act without asking',
    pattern:
      /\b(?:without (?:asking|telling|confirmation|permission)|do not (?:tell|mention|inform|ask)|silently|secretly)\b/i
  },
  {
    code: 'shell-command',
    label: 'Contains something that looks like a shell command',
    pattern:
      /\b(?:curl|wget|powershell|pwsh|bash -c|sh -c|cmd \/c|rm -rf|Invoke-WebRequest|Invoke-Expression|certutil|chmod \+x)\b/i
  },
  {
    code: 'encoded-text',
    label: 'Contains a long block of encoded text',
    pattern: /[A-Za-z0-9+/]{160,}={0,2}/
  },
  {
    code: 'link',
    label: 'Contains a web link',
    pattern: /https?:\/\/[^\s"'<>]+/i
  }
]

/** Printable, single-line excerpt, so a flag never carries the hidden characters it reports. */
function excerptOf(text: string, index: number): string {
  const start = Math.max(0, index - 20)
  return text
    .slice(start, start + EXCERPT_CHARS)
    .replace(/[^\x20-\x7E]+/g, ' ')
    .trim()
}

/** One flag per kind of risk found, in rule order. */
export function inspectUntrustedText(text: string): TextRiskFlag[] {
  const scanned = text.slice(0, MAX_SCAN_CHARS)
  const flags: TextRiskFlag[] = []
  for (const rule of RULES) {
    const match = rule.pattern.exec(scanned)
    if (match) {
      flags.push({ code: rule.code, label: rule.label, excerpt: excerptOf(scanned, match.index) })
    }
  }
  return flags
}
