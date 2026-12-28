# WS71-1 · Styled Markdown behind the composer

Branch `ws71/styled-layer-prototype` targets `0-30-1/integration`. The prototype runs in a temporary Electron profile and leaves the shipped composer unchanged.

## Summary

Text stroke, code tint and overlaid bullets kept the textarea's line breaks and stayed within 1px in both bundled fonts. Synthesized italics exceeded the limit in Nunito Sans. The screenshots show the remaining styles with italic syntax left plain.

| Light | Dark |
| --- | --- |
| ![Light composer](../images/ws71-light.png) | ![Dark composer](../images/ws71-dark.png) |
| ![Light selection](../images/ws71-light-selection.png) | ![Dark selection](../images/ws71-dark-selection.png) |

## Files Changed

- [layer.mjs](../../scripts/spike/composer/layer.mjs) renders Lezer segments behind the existing Nuxt UI textarea.
- [run.mjs](../../scripts/spike/composer/run.mjs) opens the real app, compares native ranges with the layer and times repeated keys.
- [The spec](../../.kleron/wiki/spec-composer-faux-formatting.md) records the measurements and the decision on italics.

## Test Plan

To reproduce the prototype, use commit `8cee0890`. The runner on the [full implementation branch](ws71-2-composer-formatting.md) exercises the built-in layer. From the repo root on Linux with a 1× display, run the following commands. The runner writes screenshots under `out/ws71/` and prints the worst errors in CSS pixels and the key timings.

```sh
node_modules/.bin/electron-vite build --outDir "$PWD/node_modules/.cache/ws71"
xvfb-run -a -s '-screen 0 1920x1200x24' node scripts/spike/composer/run.mjs node_modules/.cache/ws71
```

Verify zero misplaced characters and at most 1px drift with slant off. Compare the light and dark captures, including the selection across two lines. The two typing trials per condition start at 4,000 characters and keep the layer enabled for the full styled runs.
