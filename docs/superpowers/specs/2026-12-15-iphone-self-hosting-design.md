# Connecting an iPhone to a self-hosted Tormie server

Revised design · 15 December 2026 · Interaction study and original baseline. See the [implemented personal-server preview](../../personal-server.md) for current behavior.

Open directly to sign-in. Apple, Google and email are immediately available. People who host their own data can choose a quieter action below and connect from one screen without a Tormie-hosted account. Someone starting from scratch should reach that same entrance through either a [manual guide or an AI-assisted installation](2026-12-15-self-hosting-guide-draft.md). The phone should need no typing when the computer is nearby.

## Baseline before implementation

Source review at `1b1e6b11` plus local changes. No installed build or production service was exercised.

- The [signed app](../../../apps/ios/TormieReleaseApp.swift) starts [LiveWorkspace](../../../apps/ios/LiveWorkspace.swift). Its startup task calls `configure()`, and `AccountSignIn` discovers sign-in providers. A fresh install uses `https://api.tormie.com`. [Help & about](../../../apps/ios/AppSettings.swift) displays the host. Neither view lets a person choose a different origin.
- [LiveCore](../../../apps/ios/LiveCore.swift) already accepts a custom origin and keys workspaces by origin and user UUID. [WorkspaceStore](../../../apps/ios/WorkspaceStore.swift) supports an environment override and persisted selection. It writes the selected address during configuration. Changing just the sign-in view would still allow an initial hosted request.
- [Operations](../../operations.md) covers a standalone service. The [Linux templates](../../../ops/production/README.md) cover packaging, HTTPS and backups. [Server authentication](../../../server/http.mjs) currently offers public email registration. A private first-account flow, closed registration, an installable Compose release and iPhone pairing all need new work.
- [CLI device sign-in](../../api-v1.md#native-cli-device-sign-in) issues a scoped API grant. A phone needs its own interactive session visible in [Devices](../../api-v1.md#devices-and-recent-sign-ins). The existing terminal grant and OAuth exchange code cannot be used as phone invitations.

## 1. Open on the login screen

Keep one screen for all common sign-in methods. The welcome plays inside the illustration area. There is no initial server chooser, full-screen animation, onboarding carousel or Continue gate.

| Top to bottom | English | Simplified Chinese | Action |
| --- | --- | --- | --- |
| Welcome | Leave something here. Return to it together. | 先记下来。以后一起回看。 | Decorative, automatic and finite. |
| Apple | Continue with Apple | 通过 Apple 继续 | Use the native Apple control. |
| Google | Continue with Google | 通过 Google 继续 | Use the Google mark and supported login. |
| Email | Continue with email | 使用邮箱登录 | Open the existing sign-in and registration form. |
| Secondary link | Use a self-hosted server | 连接自托管服务器 | Open the single connection view. |

The three primary actions share a 55 pt minimum height, 13 pt spacing and a 16 pt corner radius in the study. Use the official controls and [Apple](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple) and [Google](https://developers.google.com/identity/branding-guidelines) guidance for shipping assets. Give the bottom link a 44 pt touch target, a server symbol, a short rule on either side and a navigation chevron. No self-hosting copy competes with the welcome. Use high-contrast system colors, Dynamic Type, a scrollable container and a keyboard-safe layout.

**Timing.** The HTML study uses [GSAP Timeline](https://gsap.com/docs/v3/GSAP/Timeline/) with a jointed vector companion, a paper airplane and a traced flight path. The plane echoes the [Mac login](../../../apps/macos-prototype/web/account-ui.mjs). Native delivery can use SwiftUI keyframes and a layered vector asset. The form is already in its final position at time zero.

| Time | Movement |
| --- | --- |
| 0–300 ms | The folded-paper companion lifts its head and opens its eyes. The wordmark settles in place. |
| 300–900 ms | A paper plane draws a loop behind the companion. The two halves of the welcome appear 170 ms apart. |
| 900–1,400 ms | The sleeve finishes a wave. The eyes follow the plane and blink as it reaches the top right. |
| 1,400–1,750 ms | The character settles and all illustration motion stops. |

Tapping any sign-in method immediately takes precedence. Stop the welcome when leaving. Back, provider cancellation and app foregrounding return to a still screen. Do not replay on active-session restore. Reduced Motion, VoiceOver and unavailable assets get a complete static layout. No launch sound, haptic or spinner while waiting for decorative assets.

**No hidden hosted detour.** Retain the release's supported sign-in methods in local configuration. On a new install defer hosted service discovery until a hosted method is used. Check actual provider availability before starting that flow. Omit unavailable options on a known configuration. Offline or stale provider state keeps the self-hosted link usable. Guard the [root task and foreground resume](../../../apps/ios/LiveWorkspace.swift) as well as the view task. A stored default alone is not proof of a prior choice. Preserve verified existing sessions, custom origins, QA overrides and the legacy endpoint migration.

## 2. One connection screen

Use a single navigation push with a back action. The guide is help, outside the sign-in path.

- **Scan to connect** occupies a quiet sage surface with corner marks and a small folded note. Tapping it requests camera access in context. A selected-image button is an alternative for a code already on the phone. Decode locally, discard the image, stop the camera and accept one result. The scanner, progress and errors reuse the same view.
- **Server name** accepts a DNS name with an optional port or a full HTTPS origin. Interpret a bare hostname as HTTPS. A nickname alone cannot locate a server without a directory. Avoid a central lookup. Keep the complete destination visible during connection. Only accept trusted origins and codes that the person generated themselves.
- **Verification code** is one input with numeric keyboard, paste, accessible reading and six digits including leading zeros. Accept spacing. Enable **Connect** once both fields are complete. A QR supplies those same two values and submits immediately. No second tap, matching illustrations, secondary device approval or separate success page.
- **Need a server? Setup guide** opens the official getting-started section. Return to the same form with the hostname preserved. Clear expired credentials. Never pass the entered hostname, code or account to the website.
- During automatic sign-in, show the actual destination without adding an artificial delay. On success go directly to the existing [Chat guide](../../../apps/ios/OnboardingGuidance.swift) for an active new user, otherwise return to Notes or the intended destination. Display the server identity in Settings. Do not create a message, upload old files, import records or start model processing as part of login.

Keep the [release permission descriptions](../../../apps/ios/Release/Info.plist) accurate for scanning and local network requests. The current camera purpose mentions video only. Request permissions on use, consistent with [Apple’s privacy guidance](https://developer.apple.com/design/human-interface-guidelines/privacy) and [TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy).

## 3. Official guide and downloads

The [support page](https://tormie.com/support/) and [downloads](https://tormie.com/download/) are live. The self-hosting sections below are proposals. During review the public `/docs/` route returned 404. The prototype links these destinations locally and marks the release as unavailable.

| Entry | Proposed destination | Return path |
| --- | --- | --- |
| iPhone → Setup guide | `https://tormie.com/support/#getting-started` | Return to the open connection form. |
| Getting started → Server download | `https://tormie.com/download/#self-hosting` | Server download → Setup guide. |
| Downloads → iPhone | [Current iPhone section](https://tormie.com/download/#iphone) | Getting started → Connect iPhone. |
| Setup with AI | Copy the prompt in the same guide. | Finish in the owner’s private session and display the code there. |

Use one verified release manifest to associate the server artifact, version, architecture, checksum, minimum client and matching instructions. Include the pinned guide and prompt in the bundle. Keep an older release linked to its own instructions. Validate both directions from [Support](../../../apps/website/public/support/index.html) and [Download](../../../apps/website/download/index.html) before enabling the app link. An unavailable release gets clear availability text, with no broken download or fictitious installer. See the [guide draft](2026-12-15-self-hosting-guide-draft.md).

## 4. Move consent to code creation

The signed-in owner opens **Devices → Connect iPhone** and deliberately generates a sign-in code for the displayed account. For a fresh deployment, establish the first owner through local-only setup with public registration closed first. The owner sees a plain QR, hostname, digits grouped 3 + 3, remaining time, regeneration and the warning “Anyone with this code can sign in. Keep it private.” No agent, public setup page, terminal transcript or support log receives the login material.

**The code is a temporary credential.** Someone who captures it can sign in first. The previous design’s extra device approval would help against that risk, but adds a second decision the owner explicitly removed. Disclose the consequence before code creation. The phone must also warn people to scan only a code they obtained from their own server. A malicious server with a valid certificate can still serve its own workspace. Keep the hostname prominent, never merge accounts or auto-transfer local data, and provide immediate sign-out and device revocation.

Proposed protocol for review, separate from existing CLI grants and OAuth exchange codes:

1. Use a cryptographically random six-digit code on a personal instance, bound to the issuer session, account UUID, exact origin and expiry. A versioned QR carries the origin and that code. The study uses a two-minute lifetime and retires a code after five wrong guesses. Treat these as starting values for review. Store a keyed verifier. Rate-limit issuance and guesses per origin, source and account where known. Regeneration, issuer logout, expiry and successful use invalidate it. Review aggregate guess probability and denial of service before allowing concurrent codes on multi-user services. [OWASP’s guidance on one-time credentials](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html#url-tokens) informs these safeguards.
2. Validate the exact HTTPS origin locally. Reject credentials, arbitrary paths, query strings, fragments, loopback, ambiguous names, unrelated QR types and redirects. Preserve [transport security](https://developer.apple.com/documentation/security/preventing-insecure-network-connections). Require the expected Tormie product, compatible API and proposed `phone_code_v1` capability from a credential-free, cookie-isolated configuration request. Post the code only to that checked origin over TLS. Keep secrets out of links, diagnostics, analytics, previews and backups.
3. Atomically consume the challenge and issue one separately revocable native session. Bind an idempotent receipt to a fresh phone proof so a lost response can recover only the same result on the same phone. Never give a second device the already-issued session. On cancellation, reconcile uncertain outcomes and revoke incomplete sessions. Verify the exact realm, UUID and account through `/api/v1/auth/session` before committing the selected server and Keychain entry. Do not reuse old credentials or accept late responses from superseded attempts.
4. Rotate to a signed-in receipt in the owner view on verified completion. Remove the QR and digits on consumption. A lost phone can be revoked through [Devices](../../api-v1.md#devices-and-recent-sign-ins). Recover a lost owner account independently.

## 5. Failures stay in place

| Situation | Recovery |
| --- | --- |
| Camera unavailable or denied | Allow manual entry or the system image picker. Never request full photo-library access to decode one selected image. |
| Invalid or expired code | Clear the digits, keep the hostname and ask for a fresh code on the signed-in server. Use one generic rejection for invalid guesses. |
| No route to the host | Check Wi-Fi, VPN and local network permission. Retry from the same screen. A server-side health check cannot verify the phone’s route. |
| Invalid certificate, different product or redirect | Stop before sending the code. Correct the address or certificate. No downgrade or fallback to the hosted service. |
| Unsupported server | Explain the required upgrade and open the corresponding official instructions. Preserve Web access on the existing server. |
| Phone replacement | Generate a new code in the existing signed-in Web account. Revoke the old phone if necessary. |
| Server change | Show pending upload counts before sign-out. Keep drafts and originals with their original origin and UUID. Rebind system capture, Watch and background work only after identity verification. |

## 6. Evidence and release checks

[Bitwarden](https://bitwarden.com/help/change-client-environment/) puts server choice on the login surface. An explicit text action makes it easier to find here. [Nextcloud](https://docs.nextcloud.com/server/stable/user_manual/id/groupware/sync_android.html) illustrates a QR carrying sign-in information. Use a short-lived code in place of a persistent app password. [Jellyfin](https://jellyfin.org/docs/general/server/quick-connect/) uses another logged-in client to approve a connection. Tormie obtains the owner’s intent at issuance to preserve the direct scan path. The [Immich release guide](https://docs.immich.app/install/docker-compose/) informs the pairing of versioned downloads and instructions.

Test first-frame button access, no motion replay, accessibility settings, hosted provider availability, a blocked hosted domain, certificate rejection, QR parsing, expired codes, competing phones, cancellation, lost responses, storage failure, revocation, restore and cross-server isolation. On physical iPhone, test permission prompts, the live camera, private networks, hardware keyboards and VoiceOver. Verify new server setup, backup restore, onboarding, hosted login and release links independently.

The local bilingual study was exercised in Chromium and WebKit across 12 scenarios at 320, 390, 976 and 1,366 CSS pixels. Selected cases used larger text, English, dark mode and reduced motion. Checks covered immediate input, simulated scan, manual redemption, renewal, old-code rejection, sign-in, cancellation and both guide links. No remote requests or unexpected horizontal overflows were observed in the final runs. Core Image decoded the exported QR as the same synthetic hostname and six digits printed on the page. These study results predate the service and iPhone implementation.
