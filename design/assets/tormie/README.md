# Tormie paper spirit assets

The owner selected the folded-paper spirit direction and asked for a more anime-like, personified companion. These seven state illustrations were generated with the built-in `image_gen` tool on October 30, 2026, using the same full-character reference. The cream paper body, sage folded corner, green eyes, dark contours and small paper sleeves define the shared identity.

The files are local prototype assets. This selection establishes the character direction; it does not finalize the production icon or a shipped brand identity.

| State | File | Intended expression |
| --- | --- | --- |
| Idle | `idle.png` | Calm attention |
| Wave | `wave.png` | Small greeting |
| Listening | `listening.png` | Hand beside the head |
| Thinking | `thinking.png` | Hand below the chin |
| Saved | `saved.png` | Quiet closed-eye contentment |
| Rest | `rest.png` | Seated, peaceful, eyes closed |
| Photo | `photo.png` | Holding one synthetic landscape photo |

All seven sprites are 1254 × 1254 RGBA PNGs with verified transparent pixels and opaque character pixels. Each output was inspected visually and copied without resampling, background removal or alpha edits. They are static state illustrations; application motion and reduced-motion behavior require separate implementation and verification.

`app-icon.png` is a byte-for-byte copy of `outputs/brand-icons/2026-10-30/tormie-page-pal-anime-icon-v3.png`. It is a 1254 × 1254 RGB icon exploration with an opaque background, not a transparent sprite or a final production icon.

`prompts.json` records the exact prompts used for the seven generations. `manifest.json` records file metadata, source identifiers and the current concept status. No source references imply access to a real user's records.

## Small Web opening illustration

`opening.webp` is the small static Web opening illustration. It is a byte-for-byte copy of the existing public site's `apps/website/public/assets/companion-small.webp` (4,614 bytes; SHA-256 `b2b02a852d7039e291232dbff877387dbbfd0d880bec1669ef007c6be88deb6f`). No new image generation or alteration was performed. It keeps the opening shell independent of the full-size pose and JavaScript companion component; status and retry remain usable if the image fails.

## macOS Dock refinement

`macos-icon.png` is the separate November 9 macOS icon with alpha corners. See [its prompt and packaging record](macos-icon.md). The earlier `app-icon.png` remains the iOS/reference asset.

## Sharing scan seal

`scan-seal.png` is the November 12 sharing-only variant generated with the built-in image tool from `idle.png`. It keeps the folded corner and large eyes and creates a blank body for the actual download QR. The renderer fills that reserved region and draws unchanged QR modules with their quiet zone. This asset contains no QR data, user content or private URL, and does not replace the app icon or companion states. The prompt is in [scan-seal-prompt.md](scan-seal-prompt.md).
