# Continuous sharing, a Tormie scan seal and eight templates

The owner's follow-up clarified three outcomes: let long content determine the card height, integrate the download code into Tormie itself, and offer more deliberate templates with their own fonts, layout and colors. This supersedes the earlier 1440px automatic cap and separate signature/code composition.

## Templates

| Template | Typography | Composition |
| --- | --- | --- |
| Paper | Platform sans, 1.65 leading | Warm white, balanced reading margins |
| Book | Bundled Noto Serif SC regular instance, 1.76 leading | Cream paper, narrower measure, generous page margins |
| Marker | Platform sans, 1.70 leading | A quiet pale-green highlight following each actual line |
| Night | Platform sans, 1.78 leading | Soft dark green, off-white ink, wider margins |
| Letter | Bundled LXGW WenKai Lite regular, 1.88 leading | Warm peach paper, handwritten glyphs, open line rhythm |
| Field notes | Platform sans, 1.62 leading | Wider pictures, higher photo allowance, caption-like text rhythm |
| Margin | Avenir Next with Chinese fallback, 1.85 leading | Offset reading axis and a small margin rule |
| Typewriter | Menlo with Chinese fallback, 1.70 leading | Monospaced Latin/code and a quiet gray paper |

These are actual font and geometry differences, rather than eight background swatches. Chinese font substitution was discovered during Simulator proof: system Songti/Kaiti names were unavailable and silently became New York. Book and Letter now register their own renamed open-font bundles, with glyph outlines retained and complete licenses. Actual native proof identifies `TormieBook-Regular` and `TormieLetter-Regular`. [Font sources, modifications, licenses and resource costs](../design/fonts/README.md) are recorded separately. These fonts apply only to sharing; the workspace typeface is unchanged.

## Height and content

Automatic cards grow vertically at reading width. Text stays at its selected/automatic size, instead of shrinking to fill a ratio. All selected words, paragraphs and Unicode graphemes remain recoverable through exact copy and layout ranges. Multiple original photos keep their order and aspect ratio and can share a card. Fixed square, portrait and story formats remain explicit choices.

A 12,000px bitmap-height budget bounds mobile image memory. Content beyond that budget continues on the next fitted card without truncation. This is not an unbounded-canvas claim. Long previews scroll at reading width on Web/Mac and SwiftUI, so a long selection does not become an illegible thumbnail.

## Scan seal

The new sharing-only `scan-seal.png` was generated using the built-in image tool from the existing companion. Its prompt and provenance are in [the artwork record](../design/assets/tormie/scan-seal-prompt.md). It preserves the folded corner, large eyes and paper body and reserves a clear body region for the code. It does not replace the app icon or companion states.

The actual matrix is deterministic and unchanged. It still encodes `https://tormie.com/download/`, the existing platform/private-beta page, with correction M and four quiet modules. Artwork never paints over code modules. A quiet Tormie name completes the unified mark below the character. Signature and code toggles remain available.

Module size adapts to the measured automatic document: 5, 9 or 13px. Short cards keep a compact code; long and extreme images use a larger carrier/code. Smaller 5–7px trials failed full-image decoding on some long 360px reductions and were rejected. At the adopted sizes, the browser proof includes PNG and JPEG quality-65 reductions for every template/length and 12,000px images.

## Implementation and distribution boundaries

Web/Mac share the same renderer and first-party font loader. A font must load before image export, and a failed font disables stale export until another template or retry succeeds. The owner-bound photo loader and selected-content boundaries remain. Static routes allow only named image/font resources; asset prompts, font source metadata and account data are not served.

The Mac bundle, private Web overlay and iOS release-resource preparation include the required carrier/fonts and applicable licenses. The website build bundles matching font/art assets and font licenses for its synthetic playground. No deployment, service change, external message, account mutation, merge or TestFlight upload is implied.

## Verification

Receipts and synthetic image artifacts are outside Git at `/Users/xiongxinwei/.codex/outputs/tormie-templates-20261112/`. Comparison text is synthetic; the Field notes photograph is an existing public website demonstration asset. No private records or model calls are used by the probes.

- Final full repository run (`npm test`): 984 passed, zero failed, one optional skip. The earlier pre-font pass was also green (982 passed, one optional skip).
- Sharing/core/actual shared Web–Mac acceptance after first-party font loading: 30 passed. The final real-service Web/Mac font-resource assertions and font-failure regression passed (19 checks); the final share UI file passed all nine cases, including retention of the resolved size when switching Automatic off.
- Browser proof renders all eight templates at short/paragraph/long lengths, plus extreme-content pages, as actual 1080px PNGs and 360px PNG/JPEG reductions. All 52 reduced PNG/JPEG samples decoded to the intended URL, including the 12,000px source cards.
- Final actual UIKit probe covers all eight template faces, exact text range/reconstruction checks, long cards, extreme-content continuation, image-only eligibility and photo aspect ratio. Fifteen full-size outputs and fifteen 360px reductions all decoded correctly. The native font names are asserted as the bundled faces, and missing Book/Letter fonts reject the template instead of silently substituting. The long SwiftUI studio was captured and visually checked at reading width.
- Full Simulator app build, website build/tests and release-resource packaging passed. A build invalidated by a concurrent source edit was discarded; the frozen-source build was rerun and passed.

Native Chinese paragraph tails are balanced with separately tracked visual line breaks. Removing only those inserted breaks reconstructs the exact input; copy still uses the raw document. This fixes dangling one/two-character tails without editing saved records. Final source type checks and `npm run check` passed. Physical-device scanning, external social-app compression and native system-share cancellation are separate acceptance layers; none is claimed by a local render or Simulator screenshot.
