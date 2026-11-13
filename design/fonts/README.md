# Sharing template fonts

These fonts belong only to the local share-card templates. Default workspace reading continues to use platform fonts. Browser faces load from the product's own static assets when Book, Letter or Field notes is selected; native fonts are registered from the application bundle. No font CDN receives a record or request.

| Template | Upstream font | Bundled family | License |
| --- | --- | --- | --- |
| Book | [Noto Serif SC](https://github.com/google/fonts/tree/main/ofl/notoserifsc) | Tormie Book / `TormieBook-Regular` | [SIL OFL 1.1](Noto-OFL.txt) |
| Letter | [LXGW WenKai Lite](https://github.com/lxgw/LxgwWenKai-Lite) | Tormie Letter / `TormieLetter-Regular` | [SIL OFL 1.1](WenKai-OFL.txt) |
| Letter and Field notes, Latin | [Caveat](https://github.com/googlefonts/caveat) | Tormie Cursive / `TormieCursive-Regular` | [SIL OFL 1.1](Caveat-OFL.txt) |

The November 14 Web/Mac refinement adds Caveat at static weight 400, retaining all upstream glyphs and renaming the family. Its WOFF2 adds 103,516 bytes and is shared by Letter and Field notes. Both templates wait for this face and Tormie Letter before measuring/exporting mixed-language cards. Chinese uses Tormie Letter; unsupported symbols retain platform fallback. The November 14 cross-platform refinement also bundles a 266,076-byte TTF decompressed from the same WOFF2 for iPhone, retaining its outlines and application-specific family names. Native CoreText cascades to Tormie Letter for Chinese. Independent font selection can use these faces on any share-card theme. Its upstream source and SHA-256 values are recorded in the manifest.

Downloaded on November 12, 2026 from the upstream GitHub raw files. Original source SHA-256 values, packaged sizes and artifact hashes are in [manifest.json](manifest.json). Noto's variable font was instantiated at weight 400. Both modified family names were changed to application-specific names; the original copyright and license metadata remain. No glyphs were subsetted from user text. The upstream lite font's own coverage remains; unsupported glyphs use platform fallback.

The three native TTF resources total approximately 29.1 MB before application compression. The Book and Letter browser WOFF2 resources total approximately 11.0 MB; the additional Web/Mac cursive face adds about 104 KB. Each face loads only for its corresponding templates. Copies of the licenses are packaged with native/Mac resources and public Web/website font distributions. These resource costs are deliberate to keep Chinese glyphs consistent across Mac and iPhone.

Upstream source files:

- `https://raw.githubusercontent.com/google/fonts/main/ofl/notoserifsc/NotoSerifSC%5Bwght%5D.ttf`
- `https://raw.githubusercontent.com/lxgw/LxgwWenKai-Lite/main/fonts/TTF/LXGWWenKaiLite-Regular.ttf`
