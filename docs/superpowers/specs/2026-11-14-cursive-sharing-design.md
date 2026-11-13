# Cursive cards and reliable Web/Mac sharing

The owner requested Cursive on suitable cards and better sharing, and selected Web / Mac first. This is a small refinement of the shared local studio.

## Approach

Use a bundled, static regular Caveat face, renamed Tormie Cursive, for Letter and Field notes. Retain Tormie Letter as the Chinese handwriting fallback. These are implementation choices within the requested scope. A platform-only `cursive` stack varies between computers; a global font change would affect unrelated reading. The remaining six templates retain their typography. All fonts load from first-party assets before layout and encoding.

## Behavior

Show an Aa sample for the cursive styles and a short Cursive label. Keep selected text copy available while image resources fail or prepare. Invalidate the previous PNG immediately whenever the preview changes; image export requires the current completed PNG. Failed fonts or encoding expose Retry preview. A cancelled native/system share keeps the current preview and settings ready for another attempt. Save image explicitly reports its outcome; browsers without file sharing explain the download fallback.

## Boundaries and proof

Preserve exact selected words, authors, photo order, owner checks, cancellation cleanup, and local rendering. No public links, model calls, account changes, native iPhone changes or deployment are part of this refinement. Verify Chromium and WebKit, the Mac host adapter, delayed/failed encoding, missing fonts/photos, and packaged font routes/licenses using synthetic content.
