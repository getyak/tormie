import { docsPages } from './src/docs-pages.mjs';
import { personalServerBundle } from '../../scripts/pack-personal-server.mjs';
import { languagePages } from './src/language-pages.mjs';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';

const sharedStyles = readdirSync(new URL('../web/', import.meta.url)).filter(name => name.endsWith('.css'));
const webPreview = process.env.TORMIE_WEB_PREVIEW_URL;
if (webPreview && (!URL.canParse(webPreview) || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(webPreview))) {
  throw new Error('TORMIE_WEB_PREVIEW_URL must point to a loopback Web workspace.');
}

export default defineConfig({
  resolve: { alias: { ...Object.fromEntries(sharedStyles.map(name => ['/' + name, fileURLToPath(new URL('../web/' + name, import.meta.url))])), '/vendor/markdown-it': fileURLToPath(new URL('../../node_modules/markdown-it', import.meta.url)) } },
  build: { rollupOptions: { input: {
    main: fileURLToPath(new URL('./index.html', import.meta.url)),
    docs: fileURLToPath(new URL('./docs/index.html', import.meta.url)),
    story: fileURLToPath(new URL('./story/index.html', import.meta.url)),
    download: fileURLToPath(new URL('./download/index.html', import.meta.url)),
    cli: fileURLToPath(new URL('./cli/index.html', import.meta.url)),
    playground: fileURLToPath(new URL('./playground/index.html', import.meta.url)),
  } } },
  plugins: [docsPages(), languagePages(), {
    name: 'personal-server-download',
    apply: 'build',
    writeBundle({ dir }) { personalServerBundle(dir + '/download'); },
  }, {
    name: 'local-web-entry',
    apply: 'serve',
    transformIndexHtml(html) {
      if (webPreview) return html.replaceAll('href="https://app.tormie.com/"', `href="${webPreview}/"`);
    },
  }, {
    name: 'share-font-licenses',
    generateBundle() {
      for (const font of ['newsreader', 'dm-sans']) {
        this.emitFile({ type: 'asset', fileName: 'assets/fonts/' + font + '-OFL.txt', source: readFileSync(new URL('./node_modules/@fontsource-variable/' + font + '/LICENSE', import.meta.url), 'utf8') });
      }
      for (const name of ['Noto-OFL.txt', 'WenKai-OFL.txt', 'Caveat-OFL.txt']) this.emitFile({ type: 'asset', fileName: 'assets/fonts/' + name, source: readFileSync(new URL('../../design/fonts/' + name, import.meta.url), 'utf8') });
    },
  }, {
    name: 'isolate-public-sample',
    transform(code, id) {
      if (!id.includes('/apps/web/')) return;
      if (id.endsWith('.mjs')) {
        code = code.replaceAll(/\/design\/assets\/tormie\/(?:app-icon|idle|thinking|opening)\.(?:png|webp)/g, '/assets/companion-small.webp');
      }
      if (id.endsWith('/share-core.mjs')) return "import bookFontURL from '../../design/fonts/TormieBook-Regular.woff2';\nimport letterFontURL from '../../design/fonts/TormieLetter-Regular.woff2';\nimport cursiveFontURL from '../../design/fonts/TormieCursive-Regular.woff2';\n" + code.replaceAll("'/design/fonts/TormieBook-Regular.woff2'", 'bookFontURL').replaceAll("'/design/fonts/TormieLetter-Regular.woff2'", 'letterFontURL').replaceAll("'/design/fonts/TormieCursive-Regular.woff2'", 'cursiveFontURL');
      if (id.endsWith('/share-studio.mjs')) return "import scanSealURL from '../../design/assets/tormie/scan-seal.png';\n" + code.replaceAll("'/design/assets/tormie/scan-seal.png'", 'scanSealURL');
      if (id.endsWith('/outbox.mjs')) return code.replaceAll("'tormie-outbox-v1'", "'tormie-website-sample-outbox-v1'");
      if (id.endsWith('/workspace.mjs')) return code
        .replaceAll('Saved to your account.', 'Saved in this example session.')
        .replaceAll('Tormie · AI', 'Tormie · scripted example')
        .replaceAll('id="askAfterSave" type="checkbox" checked', 'id="askAfterSave" type="checkbox"')
        .replaceAll('Brief response to text', 'Scripted reply after saving')
        .replaceAll('function startPolling() {', 'function startPolling() { return; // The in-memory public example has no remote peers.\n')
        .replaceAll("$('#accountButton').onclick = account", "$('#accountButton').onclick = () => dialog('About this example', '<p>This is a sample workspace. Notes stay in this browser session and reset when you reload. Replies are scripted examples.</p>')")
        .replaceAll('onAccount: account,', "onAccount: () => dialog('About this example', '<p>This is a sample workspace. Notes stay in this browser session and reset when you reload. Replies are scripted examples.</p>'),");
      if (id.endsWith('/workspace-composer.mjs')) return code.replaceAll('Uses only typed text, after saving.', 'Shows a fixed example. No model call.');
      if (id.endsWith('/workspace-cards.mjs')) return code.replaceAll("title.textContent = 'All records';", "title.textContent = ''; title.hidden = true;");
      if (id.endsWith('.mjs')) return code;
      if (id.endsWith('/companion.js')) return code.replaceAll(/\/design\/assets\/tormie\/[^'`]+\.png/g, '/assets/companion-small.webp');
    },
  }],
});
