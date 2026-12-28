# WS71-2 · Composer Markdown formatting

Branch `ws71/composer-formatting` includes the WS71-1 prototype results and targets `0-30-1/integration`.

## Summary

Run `npm run dev`, open Chat and type Markdown. Formatting defaults on in all modes. Toggle it in **Settings → Chat → Composer** or search the palette for **Toggle Composer Markdown Formatting**. The shortcut is unbound by default.

![Light composer](../images/ws71-composer-light.png)
![Dark composer](../images/ws71-composer-dark.png)

## Files Changed

- [Chat.vue](../../src/renderer/src/components/panels/chat/Chat.vue) keeps the native input and sends the raw draft. [ComposerMarkdown.vue](../../src/renderer/src/components/chat/ComposerMarkdown.vue) renders the styled text in the textarea slot.
- [composerMarkdown.ts](../../src/renderer/src/utils/composerMarkdown.ts) walks Lezer's tree. Its [tests](../../src/renderer/src/utils/composerMarkdown.spec.ts) cover exact text, code, partial drafts and references.
- The Chat settings tab, shared settings schema, commands and shortcuts expose the toggle. WS72-2 is still To Do.

## Test Plan

- Run [the Electron regression script](../../scripts/spike/composer/run.mjs) against an electron-vite build using the commands in [the prototype test plan](ws71-1-composer-prototype.md). It uses a temporary profile. Inspect the captures in `out/ws71/`.
- Check the setting and palette action while typing. Check IME composition, spellcheck correction, undo, Shift+Enter, Enter, prompt history, draft switching, slash and mention menus, dictation, paste and drop.

Both bundled fonts matched native wraps at 100%, 125% and 150%. Worst measured drift was 0.125 CSS pixels in development and 0.110 in the built renderer. Both typing trials per condition sustained 30 keys/s from 3,900 to 4,000 characters. Median keydown round trips were 4.05–4.46ms plain and 7.28ms styled. Formatting turns off above 4,000 characters.

The Electron interaction pass used Chromium IME events, a simulated speech recognition result and synthetic paste and drop events. Enter preserved indentation and trailing whitespace at the message persistence boundary. The test intercepted that boundary to avoid dispatching to an agent. Spellcheck showed the underline, offered suggestions and applied the correction. Prompt history retained its existing whitespace trimming.
