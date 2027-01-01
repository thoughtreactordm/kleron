# Kleron™ Trademark Policy

This document summarises the brand rights that sit alongside the MIT-licensed source code. It is a
plain-language summary, not legal advice.

## The code is free to use

The Kleron source code is released under the MIT License. You can fork it, modify it, ship it in a
commercial product, or build on it, with or without payment, for any purpose. Those rights are
granted by the LICENSE file and nothing in this document takes them away.

## The brand is not

"Kleron" is a trademark of Thought Reactor (™, claimed through use; unregistered). The name,
logomark, icon, wordmark, and the visual identity of Kleron are owned by Thought Reactor, all rights
reserved, and are **not** covered by the MIT License.

This mirrors the model used by projects like Mozilla Firefox and Chromium: the code is open, the
brand is not.

## What this means for forks

If you fork or redistribute this code in a way that makes it a distinct product, you must:

- **Remove the Kleron name** from the application title, package name, app ID, installer, window
  chrome, documentation, and any other user-facing surface.
- **Remove or replace the brand assets** listed below with your own originals.
- **Not imply affiliation or endorsement** by Thought Reactor.

You do not need permission from Thought Reactor to ship your fork; you just need to rename and
rebrand it first.

## Nominative references are fine

Truthful, factual references to Kleron are always permitted:

- "a fork of Kleron"
- "compatible with Kleron"
- "based on the Kleron source code"
- "originally derived from Kleron"

These are factual statements, not brand use, and do not require permission.

## Reserved brand assets

The following files in this repository are brand assets and are reserved. They are **not** covered
by the MIT License:

```
resources/icon.svg                     # master vector source for the app icon
resources/icon.psd                     # layered source for the raster icon
resources/icon.png                     # PNG app icon (master raster)
resources/icons/16x16.png
resources/icons/32x32.png
resources/icons/48x48.png
resources/icons/64x64.png
resources/icons/128x128.png
resources/icons/256x256.png
resources/icons/512x512.png
resources/icons/1024x1024.png
resources/kleron-icon-hex.svg          # the hex logomark
resources/kleron-icon-hex-rounded.svg  # rounded variant of the hex logomark
resources/trayTemplate.png             # system tray mark
resources/trayTemplate@2x.png
src/renderer/src/components/layout/Logo.vue  # Vue component that renders the logomark
docs/images/kleron-mark.svg            # README / social hex mark
docs/images/kleron-mark.png            # raster export of the mark
docs/images/kleron-logo-light.svg      # wordmark + mark for light backgrounds
docs/images/kleron-logo-dark.svg       # wordmark + mark for dark backgrounds
```

The logomark's vector path is also inlined in the boot splash in `src/renderer/index.html` (the
`splash-logo` SVG). That SVG is reserved; the rest of the file is MIT code.
`src/renderer/src/components/hub/HubLogoButton.vue` and the app header render `Logo.vue` and display
the application name. A fork should replace or remove all of these.

## Moving the assets

The files under `resources/` are read directly by the packaging tool (electron-builder) from those
paths and are not safe to move without updating the build configuration. They are enumerated above
rather than moved into a dedicated directory.

## Contact

For questions about brand use, contact Thought Reactor.
