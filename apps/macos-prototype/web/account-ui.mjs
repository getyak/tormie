import {localCopy,localSettings} from './local-ui.mjs';
import { icon } from './icons.mjs';
import { desktopAccountContents } from './desktop-view.mjs';
import { readPreferences, replyLanguages } from './preferences.mjs';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export function syncLabel(account, choice) {
  const {t} = localCopy(choice);
  if (!account || account.status === 'local_archive') return localCopy(choice).label('first');
  if (account.syncStatus === 'offline') return t('prefs.showingSavedRecords');
  if (account.needsReview) return t(account.needsReview === 1 ? 'desktop.recordNeedsReview' : 'desktop.recordsNeedReview', {count: account.needsReview});
  if (account.pendingUploads) return t(account.pendingUploads === 1 ? 'desktop.recordWaitingToSync' : 'desktop.recordsWaitingToSync', {count: account.pendingUploads});
  if (account.syncStatus === 'loading') {
    const loaded = Number(account.loaded || 0), total = Number(account.total || 0);
    if (total > 0) return t('prefs.loadingLoadedOfTotalNotes', {loaded: loaded.toLocaleString(), total: total.toLocaleString()});
    return loaded ? t('prefs.syncingEarlierRecords') : t('prefs.openingYourRecords');
  }
  if (account.syncStatus === 'syncing') return t('prefs.syncing');
  return t('prefs.upToDate');
}
export function accountRow(account,choice) {
  if(account.status==='local_archive'){
    const {t}=localCopy(choice);
    return '<div class="local-account"><button id="sidebar-account" class="account-row" data-action="account" aria-label="'+t('nav.open')+'" title="'+t('nav.settings')+'">'+icon('laptop',18)+'<span>'+t('nav.local')+'</span></button><button class="text-button" data-action="show-sign-in">'+t('auth.login')+'</button></div>';
  }
  const email = account.email || 'Local archive';
  const name = account.email?.split('@')[0] || 'Local archive';
  const status = syncLabel(account, choice);
  const label = email + ' · ' + status;
  const contents=desktopAccountContents({email,name,status,avatar:account.status==='local_archive'?icon('logo',22):undefined});
  const {t}=localCopy(choice);
  return '<button id="sidebar-account" class="account-row" data-action="account" aria-label="' + esc(t('nav.open')) + '" title="' + esc(label) + ' — Settings (⌘ ,)">' + contents + '</button>';
}

export function loginView(account, auth, native, gate = false) {
  const restoring = account.status === 'restoring'; const busy = account.status === 'signing_in' || auth.busy;
  const {lang,t,label}=localCopy(auth.localLanguage);
  if (gate) return '<section class="sign-in-shell"><div class="sign-in-content"><img class="sign-in-companion" src="/wave.png" alt="Tormie"><h1>' + esc(t('auth.workspaceChanged')) + '</h1><p class="sign-in-message">' + esc(t('auth.openCurrentWorkspace')) + '</p><button class="button primary auth-button" data-action="adopt-workspace">' + (account.email ? esc(t('auth.continueAs', {email: account.email})) : esc(t('prefs.continue'))) + '</button></div></section>';
  if (restoring) return '<section class="sign-in-shell"><div class="sign-in-content"><img class="sign-in-companion" src="/wave.png" alt="Tormie"><h1>Tormie</h1><p class="sign-in-message"><span class="spinner"></span> ' + esc(t('auth.openingWorkspace')) + '</p></div></section>';
  const providers = account.providers || {};
  const emailForm = '<form id="sign-in-form"><label class="sr-only" for="auth-email">' + esc(t('auth.email')) + '</label><input id="auth-email" name="email" type="email" autocomplete="username" class="auth-field" placeholder="' + esc(t('auth.email')) + '" value="' + esc(auth.email || account.lastEmail || '') + '" required><label class="sr-only" for="auth-password">' + esc(t('auth.password')) + '</label><input id="auth-password" name="password" type="password" autocomplete="' + (auth.register ? 'new-password' : 'current-password') + '" class="auth-field" placeholder="' + esc(t('auth.password')) + '" required><button class="button primary auth-button" type="submit" ' + (busy ? 'disabled' : '') + '>' + (busy ? '<span class="spinner"></span> ' + esc(t('auth.wait')) : auth.register ? esc(t('auth.register')) : esc(t('auth.login'))) + '</button><button type="button" class="auth-switch" data-action="toggle-register">' + (auth.register ? esc(t('auth.returnMobile')) : esc(t('auth.create'))) + '</button></form>';
  const social = providers.apple || providers.google;
  const disabled = busy || !native ? 'disabled' : '';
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
          ${account.configurationLoading ? '<p class="small muted" role="status">' + esc(t('auth.gettingReady')) + '</p>' : ''}
          ${providers.apple ? `<button class="auth-provider apple" data-action="oauth" data-provider="apple" ${disabled}><span class="apple-symbol" aria-hidden="true"></span>${esc(t('auth.apple'))}</button>` : ''}
          ${providers.google ? `<button class="auth-provider google" data-action="oauth" data-provider="google" ${disabled}>${icon('google', 18)}${esc(t('auth.google'))}</button>` : ''}
          ${providers.email ? email : ''}
          ${account.restoreBlocked ? '<button class="button" data-action="retry-restore">' + esc(t('auth.retrySaved')) + '</button>' : ''}
          ${!native && social ? '<p class="helper">' + esc(t('auth.macAppSignIn')) + '</p>' : ''}
          ${account.error || auth.error ? `<p class="auth-error" role="alert">${esc(auth.error || account.error)}</p>` : ''}
          ${!account.configurationLoading && !Object.values(providers).some(Boolean) ? '<button class="text-button" data-action="retry-account">' + esc(t('auth.retry')) + '</button>' : ''}
        </div>
        <button class="archive-entry" data-action="open-local-archive" ${busy?"disabled":""}>${esc(label('enter'))} ${icon('right', 14)}</button>
      </div>
    </div>
  </main>`;
}
export function accountDetails(account,preferences={},status={}) {
  const localArchive = account.status === 'local_archive';
  if(localArchive)return localSettings(account.localLanguage)+languageSettings(preferences,status,account.localLanguage||'system');
  return languageSettings(preferences,status)+'<section class="settings-section settings-account" aria-labelledby="settings-account-heading"><h3 id="settings-account-heading">Account</h3><div class="account-details"><div class="account-identity"><span class="account-avatar">' + (localArchive ? icon('logo', 22) : esc((account.email || 'T')[0].toUpperCase())) + '</span><div><strong>' + esc(account.email || 'Local archive') + '</strong><p class="small muted">' + (localArchive ? 'This archive stays on this Mac.' : 'The same Tormie account as on iPhone.') + '</p></div></div><div class="detail-row"><label>Records</label><p>' + Number(account.total || 0).toLocaleString() + '</p></div><div class="detail-row"><label>Synchronization</label><p>' + esc(syncLabel(account)) + '</p>' + (account.error ? '<p class="small muted">' + esc(account.error) + '</p>' : '') + (account.lastSyncedAt ? '<p class="small muted">Last synced ' + new Date(account.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</p>' : '') + '</div>' + (account.needsReview ? '<button class="button" data-action="review-sync">Review ' + account.needsReview + ' records</button>' : '') + (localArchive ? '<p class="helper">Sign in to see your own records. This local archive will remain separate.</p>' : '<p class="helper">Originals and edits sync with your account. Local Pi replies and files stay on this Mac for now.</p>') + '</div></section>';
}

export function languageSettings(preferences,status={},local=false) {
  const {t}=localCopy(local||'system');
  const selected=status.preferenceSaving?status.preferenceDraft:readPreferences(preferences).replyLanguage;
  return '<section class="settings-section language-settings" aria-labelledby="settings-language-heading"><div class="settings-section-heading"><h3 id="settings-language-heading">'+t('language.title')+'</h3><span class="settings-save-state" role="status" aria-live="polite">'+(status.preferenceSaving?'Saving…':status.preferenceSaved?'Saved':'')+'</span></div>'+(local?'':'<div class="settings-language-row"><div class="settings-language-copy"><label for="interface-language">Interface language <span class="settings-later">Coming later</span></label><p id="interface-language-description">Menus, labels and navigation.</p></div><select id="interface-language" aria-describedby="interface-language-description" disabled><option>English</option></select></div>')+'<div class="settings-language-row"><div class="settings-language-copy"><label for="reply-language">'+t('language.reply')+'</label><p id="reply-language-description">'+t('language.scope')+'</p></div><select id="reply-language" aria-describedby="reply-language-description reply-language-hint" '+(status.preferenceSaving?'disabled':'')+'>'+replyLanguages.map(item=>'<option value="'+item.code+'" '+(item.code===selected?'selected':'')+'>'+esc(item.code==='auto'?t('language.auto'):item.label)+'</option>').join('')+'</select></div><p id="reply-language-hint" class="settings-language-hint">'+t('language.hint')+'</p>'+(status.preferenceError?'<p class="settings-save-error" role="alert">'+esc(status.preferenceError)+'</p>':'')+'</section>';
}
