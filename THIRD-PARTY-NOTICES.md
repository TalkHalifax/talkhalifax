# Third-party notices

The Worker bundles these packages to draw story cards (`src/routes/share-card.ts`, #142). They are used unmodified, as
installed from npm at the versions in `package-lock.json`. Anything else the site loads at run time, such as Google
Fonts in the browser, is fetched from its own source and not bundled.

## @resvg/resvg-wasm 2.6.2

Draws a card's SVG as a PNG, in WebAssembly.

- Licence: Mozilla Public License 2.0, https://www.mozilla.org/en-US/MPL/2.0/
- Source code: https://github.com/thx/resvg-js (the package names its old address, github.com/yisibl/resvg-js, which redirects there). The npm
  package ships no licence file.
- It's built from resvg, also MPL-2.0: https://github.com/linebender/resvg

## Fonts

Each one ships under the SIL Open Font License 1.1 (https://openfontlicense.org), with its full licence in its package's
`LICENSE` file. The cards use their latin and latin-ext WOFF2 files, unmodified, from Fontsource. The pictures drawn
with them aren't covered by the licence.

| Package | Font and weight on the card | Copyright |
|---|---|---|
| @fontsource/inter-tight 5.3.1 | Inter Tight 700, headlines | Copyright 2022 The Inter Project Authors (https://github.com/rsms/inter-tight) |
| @fontsource/inter 5.3.1 | Inter 600, section and site name | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) |
| @fontsource/jetbrains-mono 5.3.1 | JetBrains Mono 400, source and date | Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) |
