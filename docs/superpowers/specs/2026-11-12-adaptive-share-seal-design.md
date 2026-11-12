# Continuous cards and a Tormie scan seal

Status: implementation choices under the owner's follow-up request, not a release claim.

The owner clarified that long selections should adapt as one card, and that the download QR and Tormie should be a single artistic identity, preferably with the code inside Tormie. This supersedes the 1440px automatic-height cap and separate left/right signature layout.

Automatic format lays out at readable width and type size, growing vertically with all selected text and photos. Do not reduce type to squeeze content into a preset aspect ratio. A bounded 12,000px image height protects mobile export memory; longer content continues without loss. Fixed formats remain explicitly selectable. Long previews use a bounded, full-width scroll region rather than scaling the entire long card to a tiny thumbnail. Native ranges and browser raw lines must cover the exact selection.

The footer becomes one centered scan seal: folded-paper identity, large eyes, a clear QR body, and a quiet Tormie wordmark. Use deterministic QR modules with four quiet modules. Artwork never replaces a QR matrix. Validate full PNGs, 360px reductions and representative JPEG compression. If an artistic variant fails scanning, adjust its construction before adopting it. A signature-only choice still shows the companion; a QR-only choice retains a usable code. Original media and account boundaries remain as in the reading-led sharing design.

The current public platform/beta URL remains https://tormie.com/download/. No public content publication, private-record URL or release is added.


## Template follow-up

The owner accepted the flexible direction and requested more template-specific typography, style and color. Implement eight deliberate systems rather than palette variations: Paper, Book, Marker, Night, Letter, Field notes, Margin and Typewriter. Book uses a bundled Noto Serif SC regular instance; Letter uses a bundled LXGW WenKai Lite regular. Modified font-family names are application-specific and original licenses/credits accompany distributions. Other templates use platform sans, Avenir or Menlo. Image-focused Field notes has a wider photo measure and higher image allowance; Margin uses an offset text axis. All retain the same original text and complete copy action.

QR module size is 5, 9 or 13px according to measured automatic document length. Trials with 5–7px modules failed whole-image decoding on some long 360px reductions. The adopted larger long-image mark passes the short/paragraph/long template proof plus 12,000px-image samples and JPEG reductions. Its carrier scales with the code; modules and their quiet zone remain unchanged.
