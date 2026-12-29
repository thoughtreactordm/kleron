// Splits a shell command into the simple commands it would run, so each can be classified (the
// strictest wins). This is a lexer, not a shell: input it cannot read with confidence sets
// `opaque`, which the classifier treats as `shell-other`.

export interface ShellSegment {
  /** Words after quote removal. A substitution leaves the placeholder `$(…)`. */
  words: string[]
  /** Output redirection targets (`> f`, `>> f`, `&> f`). `/dev/null` and fd dups are left out. */
  redirects: string[]
  /** Subshell nesting: a `cd` inside `( … )` or `$( … )` does not outlive it. */
  depth: number
  /** The segment's source text, for reasons. */
  raw: string
}

export interface ShellParse {
  segments: ShellSegment[]
  /** Set when the command could not be read with confidence. */
  opaque?: string
}

const SUBSTITUTION = '$(…)'

/** Every `)` in `text` closes a `(` before it. */
function isBalanced(text: string): boolean {
  let depth = 0
  for (const c of text) {
    if (c === '(') depth++
    else if (c === ')' && --depth < 0) return false
  }
  return depth === 0
}

type Pending = 'redirect' | 'skip' | 'heredoc' | null

class Lexer {
  readonly segments: ShellSegment[] = []
  opaque?: string

  private i = 0
  private word = ''
  private inWord = false
  private words: string[] = []
  private redirects: string[] = []
  private pending: Pending = null
  private heredocs: { delim: string; quoted: boolean }[] = []
  private heredocStart = 0
  private segStart = 0

  constructor(
    private readonly src: string,
    private depth: number
  ) {}

  run(): void {
    const s = this.src
    while (this.i < s.length && !this.opaque) {
      const c = s[this.i]
      const next = s[this.i + 1]
      if (c === ' ' || c === '\t') {
        this.endWord()
        this.i++
      } else if (c === '\n') {
        this.endSegment()
        this.i++
        this.skipHeredocBodies()
        this.segStart = this.i
      } else if (c === '#' && !this.inWord) {
        while (this.i < s.length && s[this.i] !== '\n') this.i++
      } else if (c === "'") {
        const end = s.indexOf("'", this.i + 1)
        if (end < 0) return this.fail('unterminated single quote')
        this.append(s.slice(this.i + 1, end))
        this.i = end + 1
      } else if (c === '"') {
        this.readDoubleQuoted()
      } else if (c === '\\') {
        if (next === '\n') this.i += 2
        else if (/^[A-Za-z]:/.test(this.word)) {
          // Keep Windows drive-path separators (`C:\Users\...`) intact instead of
          // treating them as POSIX escapes.
          this.append(c)
          this.i++
        } else {
          this.append(next ?? '')
          this.i += 2
        }
      } else if (c === '`') {
        this.append(this.readBackticks())
      } else if (c === '$' && next === '(') {
        this.append(this.readDollarParen())
      } else if ((c === '<' || c === '>') && next === '(') {
        // Process substitution: its body runs as commands.
        this.endWord()
        this.i++
        this.readParenBody()
      } else if (c === '&' && next === '&') {
        this.endSegment(2)
      } else if (c === '|' && next === '|') {
        this.endSegment(2)
      } else if (c === '&' && next === '>') {
        this.endWord()
        this.i += s[this.i + 2] === '>' ? 3 : 2
        this.pending = 'redirect'
      } else if (c === '>') {
        this.readRedirect()
      } else if (c === '<') {
        this.readInputRedirect()
      } else if (c === ';' || c === '|' || c === '&') {
        this.endSegment(next === c || (c === '|' && next === '&') ? 2 : 1)
      } else if (c === '(') {
        this.endSegment(1)
        this.depth++
      } else if (c === ')') {
        this.endSegment(1)
        this.depth = Math.max(0, this.depth - 1)
      } else {
        this.append(c)
        this.i++
      }
    }
    if (this.opaque) return
    this.endWord()
    if (this.pending) return this.fail('a redirection is missing its target')
    this.endSegment()
  }

  private fail(why: string): void {
    this.opaque = why
  }

  private append(text: string): void {
    this.word += text
    this.inWord = true
  }

  private endWord(): void {
    if (!this.inWord) return
    const word = this.word
    this.word = ''
    this.inWord = false
    const pending = this.pending
    this.pending = null
    if (pending === 'redirect') {
      if (word !== '/dev/null') this.redirects.push(word)
    } else if (pending === 'heredoc') {
      // Any quoting in the delimiter makes the body plain text.
      const quoted = /['"\\]/.test(this.src.slice(this.heredocStart, this.i))
      this.heredocs.push({ delim: word, quoted })
    } else if (pending !== 'skip') {
      this.words.push(word)
    }
  }

  /** Close the current segment and step over `width` operator characters. */
  private endSegment(width = 0): void {
    this.endWord()
    if (this.pending) return this.fail('an operator follows a redirection')
    if (this.words.length || this.redirects.length) {
      this.segments.push({
        words: this.words,
        redirects: this.redirects,
        depth: this.depth,
        raw: this.src.slice(this.segStart, this.i).trim()
      })
    }
    this.words = []
    this.redirects = []
    this.i += width
    this.segStart = this.i
  }

  private readDoubleQuoted(): void {
    const s = this.src
    this.i++
    let text = ''
    while (this.i < s.length) {
      const c = s[this.i]
      if (c === '"') {
        this.append(text)
        this.i++
        return
      }
      if (c === '\\' && '"\\$`\n'.includes(s[this.i + 1] ?? '')) {
        if (s[this.i + 1] !== '\n') text += s[this.i + 1]
        this.i += 2
      } else if (c === '`') {
        text += this.readBackticks()
      } else if (c === '$' && s[this.i + 1] === '(') {
        text += this.readDollarParen()
      } else {
        text += c
        this.i++
      }
      if (this.opaque) return
    }
    this.fail('unterminated double quote')
  }

  /** At a backtick: lex its body as nested commands. Returns the text the word keeps. */
  private readBackticks(): string {
    const s = this.src
    let j = this.i + 1
    let body = ''
    while (j < s.length && s[j] !== '`') {
      if (s[j] === '\\' && j + 1 < s.length) {
        body += s[j + 1]
        j += 2
      } else body += s[j++]
    }
    if (j >= s.length) {
      this.fail('unterminated backtick')
      return ''
    }
    this.nested(body)
    this.i = j + 1
    return SUBSTITUTION
  }

  /** At `$(`: lex a command substitution. Returns the text the word keeps. */
  private readDollarParen(): string {
    const start = this.i
    this.i++
    if (this.src[start + 2] === '(') {
      const end = this.closingParen()
      const body = this.src.slice(start + 3, end - 1)
      // `$(( … ))` is arithmetic: only what is substituted into it runs. Without a matching `))`
      // it is a command substitution that opens with a subshell.
      if (end >= 0 && this.src[end - 1] === ')' && isBalanced(body)) {
        this.readSubstitutions(body)
        this.i = end + 1
        return this.src.slice(start, end + 1)
      }
    }
    this.readParenBody()
    return SUBSTITUTION
  }

  /** Lex the commands substituted into `text`, which is otherwise data. */
  private readSubstitutions(text: string): void {
    const inner = new Lexer(text, this.depth)
    while (inner.i < text.length && !inner.opaque) {
      const c = text[inner.i]
      if (c === '\\') inner.i += 2
      else if (c === '`') inner.readBackticks()
      else if (c === '$' && text[inner.i + 1] === '(') inner.readDollarParen()
      else inner.i++
    }
    if (inner.opaque) return this.fail(inner.opaque)
    this.segments.push(...inner.segments)
  }

  /** At `(`: the index of the matching `)`, or -1. */
  private closingParen(): number {
    const s = this.src
    let depth = 0
    let j = this.i
    let quote: string | null = null
    for (; j < s.length; j++) {
      const c = s[j]
      if (quote) {
        if (c === '\\' && quote === '"') j++
        else if (c === quote) quote = null
      } else if (c === '\\') j++
      else if (c === "'" || c === '"' || c === '`') quote = c
      else if (c === '(') depth++
      else if (c === ')' && --depth === 0) return j
    }
    return -1
  }

  /** At `(`: lex up to the matching `)` as nested commands. */
  private readParenBody(): void {
    const end = this.closingParen()
    if (end < 0) return this.fail('unterminated substitution')
    this.nested(this.src.slice(this.i + 1, end))
    this.i = end + 1
  }

  private nested(body: string): void {
    const inner = new Lexer(body, this.depth + 1)
    inner.run()
    if (inner.opaque) return this.fail(inner.opaque)
    this.segments.push(...inner.segments)
  }

  private readRedirect(): void {
    const s = this.src
    // `2>`: the fd number is not a word.
    if (/^\d+$/.test(this.word) && this.inWord) {
      this.word = ''
      this.inWord = false
    } else this.endWord()
    let j = this.i + 1
    if (s[j] === '>' || s[j] === '|') j++
    if (s[j] === '&') {
      // `>&2`, `2>&1`, `>&-`: an fd dup, no file.
      j++
      while (j < s.length && /[\d-]/.test(s[j])) j++
      this.i = j
      return
    }
    this.i = j
    this.pending = 'redirect'
  }

  private readInputRedirect(): void {
    const s = this.src
    if (/^\d+$/.test(this.word) && this.inWord) {
      this.word = ''
      this.inWord = false
    } else this.endWord()
    if (s.startsWith('<<<', this.i)) {
      // Here-string: the next word is data.
      this.i += 3
      this.pending = 'skip'
    } else if (s.startsWith('<<', this.i)) {
      this.i += s[this.i + 2] === '-' ? 3 : 2
      this.heredocStart = this.i
      this.pending = 'heredoc'
    } else {
      this.i += s[this.i + 1] === '&' ? 2 : 1
      this.pending = 'skip'
    }
  }

  /** After a newline: step over the bodies of heredocs opened on that line. */
  private skipHeredocBodies(): void {
    const s = this.src
    for (const { delim, quoted } of this.heredocs) {
      const body = this.i
      for (;;) {
        if (this.i >= s.length) return this.fail(`heredoc '${delim}' is never closed`)
        let end = s.indexOf('\n', this.i)
        if (end < 0) end = s.length
        const line = s.slice(this.i, end)
        const at = this.i
        this.i = end + 1
        if (line.replace(/^\t+/, '') !== delim) continue
        if (!quoted) this.readSubstitutions(s.slice(body, at))
        break
      }
    }
    this.heredocs = []
  }
}

export function parseShell(command: string): ShellParse {
  const lexer = new Lexer(command, 0)
  lexer.run()
  return lexer.opaque
    ? { segments: lexer.segments, opaque: lexer.opaque }
    : { segments: lexer.segments }
}
