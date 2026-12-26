// Run by the local launcher with a private pipe. Keep the key out of Apple Events,
/* global ObjC, $, run */
// Terminal, system clipboard, the pairing page, and the assistant's conversation.
ObjC.import('AppKit');
function run(argv) {
  const [icon, provider, issue] = argv;
  const zh = ObjC.unwrap($.NSLocale.preferredLanguages.firstObject).startsWith('zh');
  const copy = (english,chinese) => zh ? chinese : english;
  const errors = {
    invalid: copy('Check the provider and paste the complete API key.', '请核对服务商，重新粘贴完整的 API Key。'),
    unavailable: copy('This key cannot access the selected service.', '当前密钥无法使用所选服务，请检查模型权限。'),
    network: copy('Couldn’t reach the provider. Check your connection and retry.', '暂时无法验证。请检查网络或稍后重试。'),
    keychain: copy('Unlock your login keychain and try again.', '请解锁 Mac 登录钥匙串，再试一次。')
  };
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  // osascript has no Edit menu. Provide standard keyboard actions to the
  // secure field, without ever reading the clipboard in the launcher.
  const bar = $.NSMenu.alloc.initWithTitle('');
  const item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent('Edit', null, '');
  bar.addItem(item);
  const edit = $.NSMenu.alloc.initWithTitle('Edit');
  edit.addItemWithTitleActionKeyEquivalent('Paste','paste:','v');
  edit.addItemWithTitleActionKeyEquivalent('Select All','selectAll:','a');
  item.submenu = edit;
  app.mainMenu = bar;
  const alert = $.NSAlert.alloc.init;
  alert.icon = $.NSImage.alloc.initWithContentsOfFile(icon);
  alert.messageText = copy('Set up AI replies','设置 AI 回复');
  alert.informativeText = errors[issue] || copy(
    'Notes work without a key. To chat, use your own provider key. Verification sends only the key to the provider. It stays in your Mac keychain. You decide on iPhone whether to share content. Usage may cost money.',
    '只记笔记可以跳过。想和 Tormie 聊天，请填入自己的 API Key。验证时只向所选服务商发送密钥，保存在 Mac 钥匙串中。内容处理由你在 iPhone 上授权，使用时可能产生费用。');
  const form = $.NSView.alloc.initWithFrame($.NSMakeRect(0,0,320,72));
  const menu = $.NSPopUpButton.alloc.initWithFramePullsDown($.NSMakeRect(-2,40,324,28),false);
  menu.addItemWithTitle('DeepSeek  ·  Flash');
  menu.addItemWithTitle('OpenRouter  ·  DeepSeek V4 Flash');
  menu.selectItemAtIndex(provider === 'openrouter' ? 1 : 0);
  const field = $.NSSecureTextField.alloc.initWithFrame($.NSMakeRect(0,3,320,26));
  field.placeholderString = copy('Paste your API key','粘贴 API Key');
  field.bezelStyle = $.NSTextFieldRoundedBezel;
  field.font = $.NSFont.systemFontOfSize(14);
  form.addSubview(menu);
  form.addSubview(field);
  alert.accessoryView = form;
  alert.addButtonWithTitle(copy('Verify and save','验证并保存'));
  const cancel = alert.addButtonWithTitle(provider==='none' || issue ? copy('Not now','暂时跳过') : copy('Cancel','取消'));
  cancel.keyEquivalent = '\u001b';
  alert.window.initialFirstResponder = field;
  app.activateIgnoringOtherApps(true);
  const result = alert.runModal;
  if (Number(result) !== 1000) return JSON.stringify({skip:true});
  return JSON.stringify({provider:Number(menu.indexOfSelectedItem) === 1 ? 'openrouter' : 'deepseek', key:ObjC.unwrap(field.stringValue)});
}
