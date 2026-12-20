import {localCopy,localSettings} from './local-ui.mjs';
import {presentation} from './interface-language.mjs';
import { icon } from './icons.mjs';
import { desktopAccountContents } from './desktop-view.mjs';
import { readPreferences, replyLanguages } from './preferences.mjs';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function syncLabel(account) {
  if (!account || account.status === 'local_archive') return localCopy().label('first');
  if (account.syncStatus === 'offline') return 'Showing saved records';
  if (account.needsReview) return account.needsReview + (account.needsReview === 1 ? ' record needs review' : ' records need review');
  if (account.pendingUploads) return account.pendingUploads + (account.pendingUploads === 1 ? ' record waiting to sync' : ' records waiting to sync');
  if (account.syncStatus === 'loading') {
    const loaded = Number(account.loaded || 0), total = Number(account.total || 0);
    if (total > 0) return 'Loading ' + loaded.toLocaleString() + ' of ' + total.toLocaleString() + ' notes';
    return loaded ? 'Syncing earlier records…' : 'Opening your records…';
  }
  if (account.syncStatus === 'syncing') return 'Syncing…';
  return 'Up to date';
}
export function accountRow(account,choice) {
  if(account.status==='local_archive'){
    const {t}=localCopy(choice);
    return '<div class="local-account"><button id="sidebar-account" class="account-row" data-action="account" aria-label="'+t('nav.open')+'" title="'+t('nav.settings')+'">'+icon('laptop',18)+'<span>'+t('nav.local')+'</span></button><button class="text-button" data-action="show-sign-in">'+t('auth.login')+'</button></div>';
  }
  const email = account.email || 'Local archive';
  const name = account.email?.split('@')[0] || 'Local archive';
  const status = syncLabel(account);
  const label = email + ' · ' + status;
  const contents=desktopAccountContents({email,name,status,avatar:account.status==='local_archive'?icon('logo',22):undefined});
  return '<button id="sidebar-account" class="account-row" data-action="account" aria-label="Open Settings" title="' + esc(label) + ' — Settings (⌘ ,)">' + contents + '</button>';
}

export function loginView(account, auth, native, gate = false) {
  const restoring = account.status === 'restoring'; const busy = account.status === 'signing_in' || auth.busy;
  if (gate) return '<section class="sign-in-shell"><div class="sign-in-content"><img class="sign-in-companion" src="/wave.png" alt="Tormie"><h1>Your workspace changed</h1><p class="sign-in-message">Open the current workspace to continue.</p><button class="button primary auth-button" data-action="adopt-workspace">Continue' + (account.email ? ' as ' + esc(account.email) : '') + '</button></div></section>';
  if (restoring) return '<section class="sign-in-shell"><div class="sign-in-content"><img class="sign-in-companion" src="/wave.png" alt="Tormie"><h1>Tormie</h1><p class="sign-in-message"><span class="spinner"></span> Opening your workspace…</p></div></section>';
  const providers = account.providers || {};
  const {lang,t}=presentation(null);
  const emailForm = '<form id="sign-in-form"><label class="sr-only" for="auth-email">' + esc(t('auth.email')) + '</label><input id="auth-email" name="email" type="email" autocomplete="username" class="auth-field" placeholder="' + esc(t('auth.email')) + '" value="' + esc(auth.email || account.lastEmail || '') + '" required><label class="sr-only" for="auth-password">' + esc(t('auth.password')) + '</label><input id="auth-password" name="password" type="password" autocomplete="' + (auth.register ? 'new-password' : 'current-password') + '" class="auth-field" placeholder="' + esc(t('auth.password')) + '" required><button class="button primary auth-button" type="submit" ' + (busy ? 'disabled' : '') + '>' + (busy ? '<span class="spinner"></span> ' + esc(t('auth.wait')) : auth.register ? esc(t('auth.register')) : esc(t('auth.login'))) + '</button><button type="button" class="auth-switch" data-action="toggle-register">' + (auth.register ? esc(t('auth.returnMobile')) : esc(t('auth.create'))) + '</button></form>';
  const social = providers.apple || providers.google;
  const disabled = busy || !native ? 'disabled' : '';
  const googleMark = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.75 3.27-8.09Z"/>
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"/>
    <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9Z"/>
    <path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.55 10.55 0 0 0 12 1a11 11 0 0 0-9.82 6.05l3.66 2.84C6.71 7.29 9.14 5.36 12 5.36Z"/>
  </svg>`;
  const email = social ? `<details class="auth-email-disclosure" data-keep="auth-email" ${auth.showEmail ? 'open' : ''}>
    <summary>${icon('mail', 19)}${esc(t('auth.continue'))}${icon('down', 16)}</summary>${emailForm}
  </details>` : emailForm;
  return `<main class="sign-in-shell journal-login" lang="${lang}">
    <div class="login-scene" aria-hidden="true">
      <div class="paper-flight"><div class="paper-plane"><i></i><i></i><i></i></div></div>
    </div>
    <div class="login-panel">
      <div class="sign-in-content">
        <h1>${esc(t('auth.welcome'))}</h1>
        <p class="sign-in-message">${esc(t('auth.description'))}</p>
        <div class="auth-entrances">
          ${account.configurationLoading ? '<p class="small muted" role="status">Getting ready…</p>' : ''}
          ${providers.apple ? `<button class="auth-provider apple" data-action="oauth" data-provider="apple" ${disabled}><span class="apple-symbol" aria-hidden="true"></span>${esc(t('auth.apple'))}</button>` : ''}
          ${providers.google ? `<button class="auth-provider google" data-action="oauth" data-provider="google" ${disabled}>${googleMark}${esc(t('auth.google'))}</button>` : ''}
          ${providers.email ? email : ''}
          ${account.restoreBlocked ? '<button class="button" data-action="retry-restore">Retry saved account</button>' : ''}
          ${!native && social ? '<p class="helper">Apple and Google sign-in open in the Mac app.</p>' : ''}
          ${account.error || auth.error ? `<p class="auth-error" role="alert">${esc(auth.error || account.error)}</p>` : ''}
          ${!account.configurationLoading && !Object.values(providers).some(Boolean) ? '<button class="text-button" data-action="retry-account">Try again</button>' : ''}
        </div>
        <button class="archive-entry" data-action="open-local-archive" ${busy?"disabled":""}>${esc(localCopy().label('enter'))} ${icon('right', 14)}</button>
      </div>
    </div>
  </main>`;
}
export function accountDetails(account,preferences={},status={}) {
  const localArchive = account.status === 'local_archive';
  if(localArchive)return localSettings(account.localLanguage)+languageSettings(preferences,status,true);
  return languageSettings(preferences,status)+'<section class="settings-section settings-account" aria-labelledby="settings-account-heading"><h3 id="settings-account-heading">Account</h3><div class="account-details"><div class="account-identity"><span class="account-avatar">' + (localArchive ? icon('logo', 22) : esc((account.email || 'T')[0].toUpperCase())) + '</span><div><strong>' + esc(account.email || 'Local archive') + '</strong><p class="small muted">' + (localArchive ? 'This archive stays on this Mac.' : 'The same Tormie account as on iPhone.') + '</p></div></div><div class="detail-row"><label>Records</label><p>' + Number(account.total || 0).toLocaleString() + '</p></div><div class="detail-row"><label>Synchronization</label><p>' + esc(syncLabel(account)) + '</p>' + (account.error ? '<p class="small muted">' + esc(account.error) + '</p>' : '') + (account.lastSyncedAt ? '<p class="small muted">Last synced ' + new Date(account.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</p>' : '') + '</div>' + (account.needsReview ? '<button class="button" data-action="review-sync">Review ' + account.needsReview + ' records</button>' : '') + (localArchive ? '<p class="helper">Sign in to see your own records. This local archive will remain separate.</p>' : '<p class="helper">Originals and edits sync with your account. Local Pi replies and files stay on this Mac for now.</p>') + '</div></section>';
}

export function languageSettings(preferences,status={},local=false) {
  const selected=status.preferenceSaving?status.preferenceDraft:readPreferences(preferences).replyLanguage;
  return '<section class="settings-section language-settings" aria-labelledby="settings-language-heading"><div class="settings-section-heading"><h3 id="settings-language-heading">Language</h3><span class="settings-save-state" role="status" aria-live="polite">'+(status.preferenceSaving?'Saving…':status.preferenceSaved?'Saved':'')+'</span></div>'+(local?'':'<div class="settings-language-row"><div class="settings-language-copy"><label for="interface-language">Interface language <span class="settings-later">Coming later</span></label><p id="interface-language-description">Menus, labels and navigation.</p></div><select id="interface-language" aria-describedby="interface-language-description" disabled><option>English</option></select></div>')+'<div class="settings-language-row"><div class="settings-language-copy"><label for="reply-language">Agent reply language</label><p id="reply-language-description">For new replies from Tormie and personal Agents on this Mac.</p></div><select id="reply-language" aria-describedby="reply-language-description reply-language-hint" '+(status.preferenceSaving?'disabled':'')+'>'+replyLanguages.map(item=>'<option value="'+item.code+'" '+(item.code===selected?'selected':'')+'>'+esc(item.label)+'</option>').join('')+'</select></div><p id="reply-language-hint" class="settings-language-hint">Automatic follows your request, or the note when you ask for analysis. Existing replies stay as written.</p>'+(status.preferenceError?'<p class="settings-save-error" role="alert">'+esc(status.preferenceError)+'</p>':'')+'</section>';
}
