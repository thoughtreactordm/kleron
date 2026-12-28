---
title: 'Spec: Composer Faux Formatting'
created: '2026-12-21T22:38:40.316Z'
updated: '2026-12-28T21:50:44.316Z'
---
**Status** · WS71-2 implemented on `ws71/composer-formatting` for `0-30-1/integration` · Source list: [[0-30-0-bugs-tweaks-part-2]]

## Why

Markdown typed in the chat composer looks like raw symbols. Preview bold, strikethrough, headings, quotes, lists and code while typing. The message sent stays exactly what was typed.

## Decisions

| ID | Decision |
|---|---|
| **F1** | **A styled layer behind the existing textarea.** `UChatPrompt` and its textarea stay. The layer draws the text; the textarea's own text is transparent, while its caret and selection stay visible. |
| **F2** | **Symbols stay visible, dimmed.** `**bold**` looks bold with faint asterisks. |
| **F3** | **Styling never changes a character's width.** This is what keeps the caret aligned, and it rules out real bold fonts, code fonts, different sizes and hidden symbols. |
| **F4** | **Prototype first, with a pass or fail result.** WS71-2 doesn't start until WS71-1 passes. |
| **F5** | **Fallback is CodeMirror** in `UChatPrompt`'s `#body` slot. TipTap (`UEditor`) was ruled out because it converts to and from Markdown and can change what was typed. If the prototype fails, stop and re-spec. |
| **F6** | **One setting, `chat.composerFormatting`,** default on, all modes. Off gives today's plain textarea with no layer mounted. |

## What gets styled

| Markdown | Look | How, without changing width |
|---|---|---|
| `**bold**`, `__bold__` | Heavier | Thin text stroke in the text colour |
| `*italic*`, `_italic_` | Plain | Slanted regular face dropped after WS71-1 exceeded the 1px limit |
| `~~strike~~` | Struck through | Text decoration |
| `` `code` `` and fenced blocks | Tinted background | Background only, same font, no padding |
| `- `, `* `, `+ ` list items | `•` | Symbol made transparent, bullet drawn over it |
| `1. ` list items | Dimmed number | Colour |
| `# ` headings | Bold | Same size as the rest |
| `> ` quotes | Muted text | Colour |

No styling inside code. Unclosed symbols stay plain, so half-typed text doesn't flicker. Mentions, slash commands and file paths containing `_` or `*` must not turn italic or bold.

## How it's built

- A pure function turns the draft into styled segments. It keeps every character in order, so joining the segments always gives back the draft. That property is a unit test.
- Use the `@lezer/markdown` parser that comes with `@codemirror/lang-markdown`, already a dependency, rather than a set of regexes.
- Render segments as text nodes in spans. Never use `v-html` on the draft.
- The layer copies the textarea's font, padding, line height, wrapping and width, and follows its scroll position. It must allow for the scrollbar's width.
- The layer is `aria-hidden` and ignores the pointer. The textarea remains the only thing screen readers, spellcheck and focus see.
- Colours come from theme tokens.
- During IME composition, show the textarea's own text and hide the layer.

## Prototype pass conditions (WS71-1)

Everything runs in the real app, not a mock page.

1. **Caret and selection line up** at the start, middle and end of styled runs, on wrapped lines and after scrolling, within 1px. Check at 100%, 125% and 150% zoom, with the default font and one other theme font.
2. **Lines wrap in the same places** as the plain textarea for a set of sample drafts.
3. **Typing stays fast.** Holding a key in a 4,000-character draft is no slower than today by a noticeable amount; record both numbers. The composer already turns off autosize past 4,000 characters because of lag, so past that length the layer may turn itself off.
4. **It looks good.** Michael signs off on screenshots, light and dark.

Test the bold stroke and slanted font first. If only one look fails, dropping that look is a valid pass.

## WS71-1 result · 2026-12-28

**Technical PASS with italics dropped.** Keep text stroke (0.035em), inline code tint and overlaid hyphen bullets. Leave italic Markdown plain. Michael requested the full implementation after the technical pass.

The prototype ran in Kleron 0.30.1-alpha.2 (`0-30-1/integration` at `236888ee`, Electron 45.4.1, Linux Xvfb, software rendering). Playwright attached the layer to the existing composer in a scratch project. No shipped UI changed.

**Maximum caret or selection edge error in CSS pixels**

| Theme font | 100% | 125% | 150% |
| --- | ---: | ---: | ---: |
| Nunito Sans | 0.109 | 0.025 | 0.031 |
| Space Mono | 0.063 | 0.038 | 0.052 |

Across five drafts, every non-newline character occupied the same line as in the textarea. The runner compared native collapsed and single-character value ranges with DOM ranges, including wrapped runs and the top, middle and bottom of a scrolling list. Draft text and native scroll height stayed unchanged.

**Dropped look.** Synthesizing a slant from a regular-only font alias shifted Nunito Sans by up to 3.69px at 100%, 3.65px at 125% and 2.94px at 150%. Reproduce with `Choose *red*, *green*, *blue*, *white*, or *black*.` The stroke stayed within tolerance.

**Typing.** Two trials per condition started with 4,000 characters in Nunito Sans at 100%. All 100 repeated keydowns per trial landed at the requested 30 keys/s, including with the layer active through character 4,100. Playwright keydown round trips took about 4.7ms longer with styling. These timings exclude paint and do not measure maximum throughput.

| Condition | Median per trial (ms) | p95 per trial (ms) |
| --- | --- | --- |
| Plain | 5.70, 5.90 | 7.86, 6.92 |
| Styled | 10.37, 10.68 | 12.35, 13.05 |

[Light](../../docs/images/ws71-light.png) · [Dark](../../docs/images/ws71-dark.png) · [Selection in light](../../docs/images/ws71-light-selection.png) · [Selection in dark](../../docs/images/ws71-dark-selection.png) · [Reproduction steps](../../docs/pulls/ws71-1-composer-prototype.md)

## WS71-2 implementation

Formatting is on by default in every mode. Toggle **Settings → Chat → Composer → Format Markdown in the Composer** or search the command palette for **Toggle Composer Markdown Formatting**. The command accepts a custom shortcut.

The layer uses the native textarea's default slot. It steps aside during IME composition, for disabled inputs and above 4,000 characters. It returns when the draft is short enough again. Slash command recognition uses trimmed text. Ordinary messages keep surrounding whitespace.

## Must keep working

Paste to pinned card, file drop, Enter and Shift+Enter, slash and mention menus, prompt history, dictation, spellcheck underlines and their context menu, undo, placeholder, disabled state, and draft restore when switching chats.

## Out of scope

Hidden symbols, formatting shortcuts such as Ctrl+B, list continuation on Enter, tables, images and links.

## Cards

| Card | Covers | Depends on |
|---|---|---|
| WS71-1 | Prototype and the pass conditions | |
| WS71-2 | Full version: all styles, the setting, palette toggle, tests | WS71-1 |
