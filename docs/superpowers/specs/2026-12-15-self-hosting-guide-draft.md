# Run Tormie on your own server

Proposed setup guide · 15 December 2026 · Synthetic examples

**Availability.** This is a draft for the [iPhone self-hosting proposal](2026-12-15-iphone-self-hosting-design.md). Today the repository includes a [standalone development service](../../../README.md#development), [operations guide](../../operations.md) and [Linux service templates](../../../ops/production/README.md). The release bundle, private setup screen, first-use server choice and phone pairing described here are planned. Do not expose a development server to the internet or rely on this draft for a live deployment.

### Official guide and download links

The proposed home for these instructions is **Support → Getting started → Self-hosting** at `/support/#getting-started`. The matching package belongs in **Download → Self-hosted server** at `/download/#self-hosting`. Both sections must link to one another and the same release version. The existing [iPhone download section](https://tormie.com/download/#iphone) covers client availability. The [support page](https://tormie.com/support/) and [downloads](https://tormie.com/download/) are live. The new sections are previews.

## Before you start

Prepare a computer, home server or VPS that can stay on, persistent space for your notes and original files, and a separate backup destination. Start with one server and one writer. An iPhone needs a stable HTTPS address that works from the networks where you use it.

| What you have | Choose this connection |
| --- | --- |
| A home server with no public domain | Use an existing private network with trusted HTTPS. For example, [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) can share a local service within your private network. Join the phone and host, limit access and check the generated name before enabling HTTPS. Machine names appear in [public certificate records](https://tailscale.com/docs/how-to/set-up-https-certificates). Keep public Funnel off. This example requires an additional provider and client. |
| An existing domain and reverse proxy | Choose a dedicated hostname, use a certificate trusted by the phone, preserve the expected host and forward to the local app. Use your existing network access policy. Public reachability is optional. |
| Only a local IP address or an untrusted certificate | Establish a trusted, reachable HTTPS endpoint first. A QR code cannot change the network route or make a certificate valid. |

Use the complete origin, such as `https://notes.example.test`, including a nonstandard port if required. The example is fictional. On the phone, `localhost` points to the phone itself. Do not append `/api/v1` or publish this version under a path prefix.

## Install manually

### 1. Download and verify

The proposed download page provides one versioned release for Docker Compose on supported Linux hosts, with architecture and minimum versions listed for each tested target. Use the matching guide and signed checksum manifest. Existing native installations can keep their service manager and use the same checks. No package URL or installer command is published in this draft.

The proposed release separates replaceable files from personal data.

```text
tormie/
  releases/<version>/
    compose.yaml          # Image pinned to the verified release
    environment.example   # Blank configuration
    setup.md              # Matching instructions and recovery steps
    setup-prompt.txt      # Same instructions for your AI assistant
    checksums.sha256
    checksums.sha256.sig
  config/                 # Private configuration and generated secrets
  data/                   # Persistent database and original files

separate-backup-target/   # Verified snapshots and recovery material
```

### 2. Set the destination

Set `TORMIE_PUBLIC_URL` to the exact HTTPS origin the phone will reach. That name describes the canonical address, even on a private network. Map `TORMIE_DATA_DIR` to persistent storage. Use a private environment file outside the release directory. Avoid the shared-service preview mode.

Keep the backend reachable only by the intended proxy. For a local reverse proxy, bind its backend’s published host port to loopback on a supported, current Docker Engine. Check actual network exposure, including IPv6 and firewall rules. See [Docker’s port publishing guidance](https://docs.docker.com/engine/network/port-publishing/). A container’s internal listen address and the host’s published address are separate settings.

### 3. Check the installation and create your account

The proposed installer reports each result separately. Fix any failure in place and repeat that check.

- **Storage** checks that the service can write its private data directory and reopen it after a restart.
- **Server** checks the TLS name and trust chain. `GET /api/v1/health` should identify Tormie and return `ok`. `GET /api/v1/config` should return a compatible API, sign-in methods and phone pairing support.
- **Privacy** checks that public registration and uninvited account creation through other sign-in methods are closed. Leave optional model, speech and integration credentials unset. Confirm the app does not open a hosted workspace.
- **Recovery** checks backup permissions and available space. Rehearse restoring the database, original files and required keys in isolation before relying on the service.

Create your own account privately on the trusted setup computer. For a remote server, use an authenticated, loopback-only setup channel over an authorized SSH connection. The first account requires a single-use local setup authorization. The installer closes that path after use. An existing installation opens its existing sign-in page. Never make the first public visitor the owner.

## Or give this prompt to an AI assistant

Use an assistant with authorized access to the target computer. A chat-only assistant can walk through the guide. The release, account setup and checks are the same for both paths.

```text
Help me self-host Tormie on this machine. Use the self-hosting guide at https://tormie.com/support/ and the corresponding server release at https://tormie.com/download/. Check the version, signature and iPhone one-time sign-in support. If unavailable, stop at the findings. Do not invent a download, command or QR code.

Inspect the OS, available storage, ports and existing installation. Preserve existing data. Confirm the target host, HTTPS address reachable from my phone, and home network, VPN or public access with me. Do not expose services publicly, change DNS, overwrite data or purchase anything without approval.

Use the pinned release instructions. Set up persistent storage and backups. Keep public registration and optional external processing off. Generate secrets locally. Let me create the first account privately. Do not read notes or paste any credentials, pairing secrets or codes into chat.

Check the certificate, /api/v1/health, /api/v1/config and restart persistence. Open Connect iPhone in a private owner view outside the agent transcript. Let me generate one six-digit code there. Display it with the QR, server address and expiry only in that private view. Scanning signs in immediately. Keep all login material out of logs and chat. Report verified checks, any untested phone access, backup and rollback steps.
```

## Connect your iPhone

1. In the signed-in server workspace, open **Settings → Devices → Connect iPhone**. Check the account. With your phone ready and your screen private, select **Generate a code**. The QR and six digits grant the same one-time sign-in. Anyone who sees them can sign in until the code expires or is used. Do not share the screen, code or image.
2. Open Tormie. Below Apple, Google and email, tap **Use a self-hosted server**. Choose **Scan to connect** and point the camera at the QR you just generated. Scanning signs you in directly. Only scan your own code.
3. If you prefer typing, on that same page enter the server hostname, for example `notes.example.test`, and the six-digit code. Tap **Connect**. The app uses HTTPS. You can paste the digits in one go. Nothing else needs approval on the computer.
4. The phone opens your workspace. Check the account and server in Settings before saving anything. The server immediately retires the code. To remove a phone, sign it out from Devices.

If the code expires, generate a new one and keep the same hostname. If the phone cannot reach the server, check Wi-Fi, VPN and Local Network access first. For certificate errors, repair the endpoint. If you lose your phone, sign in to the existing Web account, revoke the lost device and generate a fresh code for its replacement. No access to that account means you must first complete owner recovery.

## Keep the server recoverable

Before upgrading, take a verified backup, retain the previous release and read the migration notes. Recheck storage, reachability, sign-in, backup and original-file readback after the upgrade. If the migration changed the database format, follow the tested restore procedure for that release and reconcile newer writes before switching back. Do not run two writers against the same database.

The server operator controls the stored data and its backups. External processing depends on what is enabled later. Your hosted and self-hosted accounts remain separate even if both use the same email address. Connecting a server never transfers old notes automatically.
