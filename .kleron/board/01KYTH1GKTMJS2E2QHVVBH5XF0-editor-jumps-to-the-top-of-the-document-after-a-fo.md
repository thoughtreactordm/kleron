---
taskId: 01KYTH1GKTMJS2E2QHVVBH5XF0
title: Editor jumps to the top of the document after a format
status: todo
priority: high
labels:
  - renderer
  - editor
  - codemirror
  - bug
workstream: WS15
workstreamId: WS15-19
effort: medium
order: 43
created: '2026-07-30T22:06:42.296Z'
updated: '2026-07-30T22:06:42.296Z'
---
**Agent:** _tbd_ (effort: medium) · save a file 400 lines down and you're back at line 1.

**Goal:** Formatting leaves the viewport exactly where it was, whether it fires from format-on-save, format-on-paste, or the explicit `editor.formatDocument` command.

### Symptom
After a format pass the editor scrolls all the way to the top of the document.

### Diagnosis
**A mitigation already exists and is failing.** `applyFormatted()` (`CodeTab.vue:271-291`) knows about this exact problem — its doc comment says "A whole-document changeset would otherwise collapse the selection to the start and jump the scroller to the top." It captures `const scrollTop = view.scrollDOM.scrollTop` before dispatching and restores it on the line after:

```
view.dispatch({
  changes: { from: 0, to: view.state.doc.length, insert: formatted },
  selection: { anchor },
  scrollIntoView: false
})
view.scrollDOM.scrollTop = scrollTop   // ← this is what isn't sticking
```

**Why the restore doesn't hold (hypothesis — confirm before fixing).** CodeMirror 6 renders only the visible viewport and estimates the height of everything outside it. A whole-document replace resets the viewport to the document start, so immediately after `dispatch` the scroller's `scrollHeight` reflects only the freshly-rendered top chunk. Assigning `scrollTop = 4000` to an element whose `scrollHeight` is momentarily ~1000 **clamps silently** to the max valid value. CM then re-measures, the height estimate grows back — and the clamped scrollTop stays where it was clamped. That produces exactly "jumps to the top," and it explains why a restore that looks correct doesn't work.

Confirm by logging `scrollDOM.scrollHeight` immediately before and after the dispatch, and the resulting `scrollTop`, on a file long enough to scroll. If the clamp isn't the cause, the alternative is a later measure-phase scroll reset, which changes the fix.

### Scope
- **Use CodeMirror's own scroll API instead of the DOM property.** `view.scrollSnapshot()` (available in the installed `@codemirror/view` 6.43.6, `dist/index.d.ts:1170`) returns a `StateEffect<ScrollTarget>` capturing the current scroll position, designed to be dispatched to restore it. It is applied inside CM's measure cycle, so it is immune to the clamp above.
  - Take the snapshot **before** computing the change, and include the effect in the **same** transaction as the replace:
    `view.dispatch({ changes, selection: { anchor }, effects: snapshot, scrollIntoView: false })`
  - This is also the house pattern — `EditorView.scrollIntoView` is used at six sites (`code.ts:38`, `search.ts:299,313`, `lsp/navigation.ts:117,372`, `CodeTab.vue:518`). `applyFormatted` is the **only** place that pokes `scrollDOM.scrollTop` directly, which is why it's the only one with this bug.
- **If the snapshot alone doesn't fully settle it, replace the whole-document changeset with a minimal diff.** Computing changed ranges between `before` and `formatted` and dispatching only those is strictly better anyway: it preserves scroll and selection natively, and it also stops formatting from nuking undo granularity, fold state and decorations. There is already line-diff machinery in `shared/editSliceDiff.ts` (`lineDiff`) to build on. Treat this as the escalation, not the opening move — the snapshot fix is a few lines.
- **Audit the sibling whole-document replaces** for the same latent bug and fix or explicitly exempt each: `stores/code.ts:509` and `createEditor.ts:348` (external file-change reload — arguably the same user-visible complaint when a file changes on disk under you), and `codemirror/merge.ts:259,438,443` (diff view, where a viewport reset may be intended).
- Preserve the existing caret behavior — the line/column remap at `:272-279` is correct and should survive unchanged.
- `applyingFormat` guard and the `formatInFlight` / `queuedResave` coordination (`:139-152`) must keep working; don't let a reordered dispatch make the formatter's own edit look like user typing.

### Verify
- Open a file long enough to scroll well past the viewport, put the caret ~400 lines down, edit, and Ctrl+S with `editor.formatOnSave` on → viewport and caret both stay put.
- Same via the explicit `editor.formatDocument` command and via format-on-paste — all three go through `runFormatPass`, but verify each, since only one is on the save path.
- Format a file where the formatter changes line **count** above the caret (e.g. collapses a wrapped call) → caret tracks its logical position, viewport doesn't jump.
- Format a file the formatter leaves unchanged → no scroll movement at all (`:246` early-returns, so this should already hold — it's the regression canary).
- Type during an in-flight format → user text still wins, and the resave path still runs.
- Repeat with word wrap on, and on a file with folded regions.
- `npm run lint && npm run typecheck`.

### Lifecycle / sign-off
Independent of the other WS15 cards — no dependency on the LSP set. Serialize against anything else touching `CodeTab.vue`. Verify in the GUI from the main checkout ([[runs-app-from-main-checkout]]). Branch `ws15/format-scroll-jump`. Push → in-review. Context: [[spec-codemirror-editor]].
