// familiar/policy/shell.ts — split a shell command into the simple commands it
// would run, so every one of them can be classified (spec-familiar §5.7: the
// strictest segment wins). Kiro, for one, sends `cd <root> && git push …` as a
// single command.
//
// This is a lexer, not a shell. It knows enough POSIX syntax to find every
// command a string can start: chaining (`&&`, `||`, `;`, `|`, `&`, newlines),
// subshells, `$(…)`, backticks and process substitution (their contents become
// segments too), quoting, escapes, comments, redirections and heredoc bodies.
// Anything it cannot read with confidence makes the whole parse `opaque`,
// which the classifier treats as `shell-other`.

/** One simple command. */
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
  private heredocs: string[] = []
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
      this.heredocs.push(word)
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
    // `$((` is arithmetic, which runs no command.
    if (this.src[this.i + 2] === '(') {
      const end = this.src.indexOf('))', this.i + 3)
      if (end < 0) {
        this.fail('unterminated arithmetic expansion')
        return ''
      }
      const text = this.src.slice(this.i, end + 2)
      this.i = end + 2
      return text
    }
    this.i++
    this.readParenBody()
    return SUBSTITUTION
  }

  /** At `(`: lex up to the matching `)` as nested commands. */
  private readParenBody(): void {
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
      else if (c === ')' && --depth === 0) break
    }
    if (j >= s.length) return this.fail('unterminated substitution')
    this.nested(s.slice(this.i + 1, j))
    this.i = j + 1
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
      this.pending = 'heredoc'
    } else {
      this.i += s[this.i + 1] === '&' ? 2 : 1
      this.pending = 'skip'
    }
  }

  /** After a newline: step over the bodies of heredocs opened on that line. */
  private skipHeredocBodies(): void {
    const s = this.src
    for (const delim of this.heredocs) {
      for (;;) {
        if (this.i >= s.length) return this.fail(`heredoc '${delim}' is never closed`)
        let end = s.indexOf('\n', this.i)
        if (end < 0) end = s.length
        const line = s.slice(this.i, end)
        this.i = end + 1
        if (line.replace(/^\t+/, '') === delim) break
      }
    }
    this.heredocs = []
  }
}

/** Split `command` into the simple commands it would run. */
export function parseShell(command: string): ShellParse {
  const lexer = new Lexer(command, 0)
  lexer.run()
  return lexer.opaque
    ? { segments: lexer.segments, opaque: lexer.opaque }
    : { segments: lexer.segments }
}
