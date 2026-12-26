# Tormie on a personal Mac

Use the [v1 server source and checksum](https://tormie.com/download/#self-hosting) with the [matching guide](https://tormie.com/support/#getting-started). This preview needs Node.js 22.22 or a newer 22.x release, npm, OpenSSL and a compatible iPhone build with **Use a self-hosted server**. Keep both devices on a trusted private network. The Mac must stay awake and reachable during sync.

## From the extracted directory

```sh
npm ci
npm run build:chat
node scripts/self-host.mjs init
node scripts/self-host.mjs start
```

During setup, choose **DeepSeek** or **OpenRouter** and paste your own API key into the secure Mac window. You can also choose **Not now**. Notes, pairing and sync work either way. If you already installed this preview, the same choice appears before your next pairing unless you previously made a choice.

Leave the server running. In a second terminal in the same directory, run these commands.

```sh
node scripts/self-host.mjs status
node scripts/self-host.mjs pair
```

On the iPhone sign-in screen choose **Use a self-hosted server**. Scan the code in the Mac window, select its image or paste a QR image. To enter it manually on a new device, use **Copy server name** on the Mac. The copied name includes the local certificate fingerprint after an exclamation mark. Paste it as one value and enter the six digits. A previously paired phone can use the short hostname and port. A server with an ordinary trusted HTTPS certificate needs only the hostname and port.

The invitation is private and single-use. It lasts two minutes. Issuing another code or five invalid guesses retires it. Repeat the pair command to replace it. Keep the window and terminal open until the iPhone connects. Check the server under Help & about. Confirm a short test note has finished syncing. Other workspaces and their pending uploads stay separate.

## Turn on replies later

Run \`node scripts/self-host.mjs ai\` in the server folder on the Mac. Use a key from [DeepSeek](https://platform.deepseek.com/api_keys) or [OpenRouter](https://openrouter.ai/settings/keys). Paste it into the Mac dialog only. Never send it to an assistant or add it to a shell command. Tormie checks the [DeepSeek model list](https://api-docs.deepseek.com/api/list-models/) or [OpenRouter key metadata](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key) without sending a note or generating a reply. This checks access, not the balance or future availability of a model.

The key stays in the Mac login keychain. The private workspace stores only a provider name and a keychain reference. Changing a key takes effect automatically on the running service. A failed check leaves your previous key in place. After moving to another Mac, enter a key there. To disable replies and remove the saved key, run \`node scripts/self-host.mjs ai off\`. With TORMIE_HEADLESS=1, setup prints a reminder and leaves the decision for a Mac desktop session.

On iPhone open **Chat → Set up AI replies → Check connection**. If the provider is already recognized, choose **Review AI permissions**. Check the provider before allowing processing. When you request a reply, the selected provider can receive relevant message and note content and charge your account. You do not need to pair again. A note drafted in Chat stays a proposal until you tap the card and choose **Save**.

## Operation and recovery

- Stop with Control-C. Restart with the same start command. Repeat init only for a new empty workspace. Set TORMIE_HOME to choose a private directory before running any commands. Use the same value for every command.
- The default directory is ~/.local/share/tormie-self-host. It contains the database, original files, owner credentials and TLS private key. Keep it private. For a backup, stop the service and copy the entire directory to encrypted storage. Restore a copy offline, preserve private permissions and verify the owner and origin before reconnecting clients.
- The default port is 8379. Set TORMIE_PORT before init or TORMIE_INTERFACE before start and pair. No public forwarding is required. Allow Local Network access for Tormie and local incoming connections on the Mac. Isolated guest networks can block discovery. Do not bypass certificate warnings or disable the firewall.
- The local certificate lasts 365 days. Renew it before expiry and pair again after a certificate or hostname change. Your original workspace is keyed by the server origin and account. Keep the original hostname and port when restoring.
- The owner file is for this local instance only. Keep it out of chat, logs and Git. Public registration, third-party login and hosted AI credentials are disabled in the local launcher. A server operator can inspect the data on this Mac. Use Settings → Devices to revoke a lost phone.

## Existing trusted HTTPS deployment

For an existing, single-owner standalone service, set TORMIE_PERSONAL_SERVER=1 and set TORMIE_PUBLIC_URL to the exact HTTPS origin. Use the standalone Web entry without a shared upstream or separate Web origin. Preserve the existing data directory. Sign in as the existing owner and choose **Settings → Devices → Connect iPhone**. A closed instance needs an owner before enabling the private switch. Never enable open registration on a network-accessible bootstrap instance.

## Assisted setup

[Copy the installation prompt](https://tormie.com/support/tormie-personal-v1.txt) to a coding assistant running on the Mac. It should verify the release, preserve existing workspaces and present the login code locally. The assistant can open the local AI setup dialog and verify the status. Enter the key yourself. Keep login codes, keys and the pairing window private.
