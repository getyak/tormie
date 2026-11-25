# Faster owned image previews

GET-566. Implementation and local verification are distinct from service deployment and native distribution.

## Behavior

The shared service provides `GET`/`HEAD /api/v1/assets/:id/preview?size=480|960|1600` under the same `records:read`, account and source ownership checks as original reads. Browser image requests carry `owner`; native and Mac requests carry their expected account header. Every request, including a conditional 304, checks the current session and owner. Original assets and their download URLs retain their exact bytes and SHA-256.

Previews are separate oriented, sRGB WebP images, without upscaling or inherited EXIF metadata. Animated sources use the first frame. JPEG, PNG, WebP, GIF and AVIF are supported by the bundled decoder; HEIC/HEIF uses the installed codec where available. For single-image HEVC stills the service can fall back to local libheif, including tiled primary images. On Debian 13 the supported setup is libheif 1.23.6 via `libheif-examples` and its HEVC decoder plugin `libheif-plugin-libde265`. The converter must support `--codec-threads` and `--tile-threads`. Linux uses `/usr/bin/heif-convert` by default. `TORMIE_HEIF_CONVERT_PATH` can select another absolute path or disable the fallback with an empty value. The service uses a private temporary directory during conversion and removes it afterward. Unsupported/corrupt sources return a redacted error and retain original access. The native client can fall back to its previous bounded original reader on a missing preview endpoint or conversion rejection.

New uploads warm one 960px preview without delaying the saved-original response. Older images generate on demand. Identical concurrent requests join one conversion, with one conversion active and at most 32 distinct pending keys. Input is bounded to 30 MiB and 64 million pixels, conversion to ten seconds, and encoded output to 2 MiB. Preview bytes live in an owner/hash/algorithm/size table with 64 MiB per account and 256 MiB global logical LRU budgets. Account erasure deletes these rows; original garbage collection deletes previews after the last owned matching source is removed. No historical AI/ASR work is requested.

The default Web/Mac note feed requests responsive 480/960px previews with lazy loading and asynchronous decoding. Shared note inspection and explicit conversation image inspection request 1600px previews. Download original obtains the original route independently. Preview responses use `private, no-cache` and a digest ETag: the browser may retain bytes, but must revalidate permission before reuse. The Mac proxy preserves conditional reads and its workspace-generation boundary. Original responses keep their existing no-store policy.

iOS requests a 960px server rendition and reuses the credential-free shared connection pool. The preview cache permits at most three different image downloads; duplicate keys share a result and disappeared rows cancel their pending work. Compressed thumbnails have a 16 MiB memory budget and an account-isolated 64 MiB disk budget. Disk previews are excluded from backups, protected on iOS and removed for that owner on logout. Late results cannot repopulate the cache after logout. The full-screen viewer currently displays the loaded thumbnail; explicit original access remains independent.

## Verification

Use generated synthetic images only. The new service tests cover preview size and byte reduction, original hash preservation, deduplication, GET/HEAD/304, Cookie owner context, cross-account access, revoked sessions, scopes, invalid data and account erasure. Mac transport tests exercise the real service and conditional proxy. Browser tests verify the default feed/reader and exact original download bytes. Native tests cover fresh-instance disk reuse, owner isolation, logout, concurrent downloads, duplicate reads, cancellation and large-original rendition transport.

Final command outcomes and simulator evidence are recorded in the PR and the owner-private task report. No production speed percentile, physical-device acceptance, installed daily Mac update or TestFlight release follows from source tests alone.
