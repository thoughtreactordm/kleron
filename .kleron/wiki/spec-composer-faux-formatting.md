---
title: 'Spec: Composer Faux Formatting'
created: '2026-12-21T22:38:40.316Z'
updated: '2026-12-21T22:38:40.316Z'
---
**Status:** Cut to board · **WS71** (`ws71/integration`, cut from `0-30-0/integration`) · 2026-12-21 · Source list: [[0-30-0-bugs-tweaks-part-2]] · Does not hold up 0.30.0

## Why

Markdown typed in the chat composer looks like raw symbols. Minor things should look formatted as you type: bold, italic, lists, inline code. The message sent stays exactly what was typed.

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
| `*italic*`, `_italic_` | Slanted | Slanted version of the regular font, not the italic font file |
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

The bold stroke and slanted font are untested, so they are the first things to try. If only one look fails (say, italics), dropping that look is a valid pass.

## Must keep working

Paste to pinned card, file drop, Enter and Shift+Enter, slash and mention menus, prompt history, dictation, spellcheck underlines and their context menu, undo, placeholder, disabled state, and draft restore when switching chats.

## Out of scope

Hidden symbols, formatting shortcuts such as Ctrl+B, list continuation on Enter, tables, images and links.

## Cards

| Card | Covers | Depends on |
|---|---|---|
| WS71-1 | Prototype and the pass conditions | |
| WS71-2 | Full version: all styles, the setting, palette toggle, tests | WS71-1 |
