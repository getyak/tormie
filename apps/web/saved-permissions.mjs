// A preview must account for the entire request. Provider identity is checked
// separately by the chat surface before it labels an approval as DeepSeek.
export function webArguments(item) {
  const args = item.arguments;
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length !== 1) return null;
  const search = item.tool === 'web_search';
  const values = search ? args.queries : item.tool === 'web_fetch' ? [args.url] : null;
  if (!Array.isArray(values) || !values.length || !values.every(value =>
    typeof value === 'string' && value.trim() && !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(value))) return null;
  return { values, search };
}

export function mountPermissions(root, request, t) {
  function node(tag, text) {
    const el = root.ownerDocument.createElement(tag);
    el.textContent = text;
    if (tag === 'button') el.type = 'button';
    return el;
  }
  const status = node('p', '');
  status.setAttribute('role', 'status');
  const refresh = node('button', t('prefs.refresh'));
  refresh.onclick = load;
  const rows = node('div', '');
  rows.className = 'permission-rows';
  root.append(status, rows);
  function failure(key) {
    status.textContent = t(key);
    status.append(' ', refresh);
  }
  function modeControl(rule, article, info) {
    const select = node('select','');
    select.setAttribute('aria-labelledby', info.id);
    for (const mode of ['always','hour','ask','never']) {
      const option = node('option', t('approval.' + mode));
      option.value = mode;
      select.append(option);
    }
    select.value = rule.mode;
    if (rule.mode === 'hour') {
      info.append(node('small', t('approval.until', {time:new Date(rule.expires_at).toLocaleString()})));
    }
    select.onchange = async () => {
      if (!article.isConnected || select.disabled) return;
      const mode = select.value;
      select.disabled = true;
      try {
        const update = await request('/agent-permissions/' + encodeURIComponent(rule.id), {
          method:'PATCH', body:{mode,revision:rule.revision}, idempotencyKey:crypto.randomUUID()
        });
        if (update?.mode !== mode || update.revision !== rule.revision + 1) throw Error();
        if (!article.isConnected) return;
        const next = row({...rule,...update});
        article.replaceWith(next);
        next.querySelector('select').focus();
      } catch {
        if (!article.isConnected) return;
        select.value = rule.mode;
        failure('approval.changed');
        refresh.focus();
      }
    };
    return select;
  }
  function row(rule) {
    const article = node('article',''), info = node('div','');
    const note = rule.effect === 'create_note';
    info.id = 'permission-' + rule.id;
    const title = rule.web_target
      ? rule.web_target === 'search' ? t('approval.webSearch') : t('approval.webSite',{site:rule.web_target})
      : note ? t('approval.note') : rule.tool.replaceAll('_',' ');
    info.append(node('strong', title),
      node('small', rule.agent + ' · ' + rule.service));
    if (rule.web_target) {
      article.append(info,modeControl(rule,article,info));
      return article;
    }
    if (!note && rule.arguments != null) {
      const web = webArguments(rule);
      if (web) {
        info.append(node('small',t(web.search ? 'approval.sameSearch' : 'approval.samePage')));
        for (const value of web.values) info.append(node('bdi', value));
      }
      const details = node('details','');
      details.append(node('summary', t(web ? 'approval.details' : 'approval.sameRequest')),
        node('pre',JSON.stringify(rule.arguments,null,2)));
      info.append(details);
    }
    const ask = node('button', t('approval.ask'));
    ask.setAttribute('aria-describedby', info.id);
    ask.onclick = async () => {
      if (!article.isConnected || ask.disabled) return;
      ask.disabled = true;
      try {
        const response = await request('/agent-permissions/'+encodeURIComponent(rule.id), {method:'DELETE'});
        if (response?.revoked !== true) throw Error();
        if (!article.isConnected) return;
        const next = article.nextElementSibling || article.previousElementSibling;
        article.remove();
        if (!rows.childElementCount) status.textContent = t('approval.empty');
        if (next) next.querySelector('button,select').focus();
        else { status.tabIndex = -1; status.focus(); }
      } catch {
        if (!article.isConnected) return;
        ask.disabled = false;
        failure('approval.unconfirmed');
      }
    };
    article.append(info,ask);
    return article;
  }
  async function load() {
    status.textContent = t('prefs.refreshing');
    rows.replaceChildren();
    try {
      const {permissions} = await request('/agent-permissions');
      if (!Array.isArray(permissions)) throw Error();
      rows.replaceChildren(...permissions.map(row));
      status.textContent = permissions.length ? '' : t('approval.empty');
    } catch { failure('approval.failed'); }
  }
  return load();
}
