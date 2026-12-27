import {languages,resolveLanguage,translator} from './interface-language.mjs';
const labels={
  library:['Sign in to open your library. Notes saved on this Mac stay separate.','登录后打开资料库。本机笔记会单独保留。','登入後開啟資料庫。本機筆記會分開保留。','ログインしてライブラリを開きます。この Mac のノートは別に保存されます。'],
  chat:['Sign in to chat with Tormie, or add an Agent on this Mac.','登录后与 Tormie 聊天，或在这台 Mac 上添加智能体。','登入後與 Tormie 聊天，或在這台 Mac 上新增代理程式。','ログインして Tormie と話すか、この Mac にエージェントを追加します。'],
  activity:['Activity','活动','活動','アクティビティ'],
  add:['Add an Agent','添加智能体','新增代理程式','エージェントを追加'],
  first:['Your notes stay on this Mac.','笔记保存在这台 Mac 上。','筆記儲存在這台 Mac 上。','ノートはこの Mac に保存されます。'],
  enter:['Continue on this Mac','继续使用本地工作区','繼續使用本機工作區','この Mac で続ける'],
  attach:['Attach files','添加附件','加入附件','ファイルを添付'],
  backup:['Back up this Mac workspace','备份本地工作区','備份本機工作區','このワークスペースをバックアップ'],
  export:['Export notes','导出笔记','匯出筆記','ノートを書き出す'],
  import:['Import notes','导入笔记','匯入筆記','ノートを読み込む'],
  merge:['Copy to account','合并到账号','合併到帳號','アカウントにコピー'],
  separate:['Keep separate','保持独立','保持獨立','別々に保存'],
  later:['Later','稍后处理','稍後處理','あとで'],
  question:['Copy {n} local notes and attachments to {email}? Originals will stay on this Mac.',
    '将本机的 {n} 条笔记及附件复制到 {email}？原件将保留在这台 Mac 上。',
    '將本機的 {n} 則筆記及附件複製到 {email}？原件會保留在這台 Mac 上。',
    '{n} 件のノートと添付ファイルを {email} にコピーしますか？原本はこの Mac に残ります。'],
  done:['Copied or already present','已复制或已存在','已複製或已存在','コピー済み'],
  skipped:['Skipped','已跳过','已略過','スキップ'],
};
export function localCopy(choice){
  const lang=resolveLanguage(choice),t=translator(lang);
  return {lang,t,label:key=>labels[key][Object.keys(languages).indexOf(lang)]};
}
export function localSettings(choice){
  const {t,label}=localCopy(choice);
  return '<section class="settings-section"><div class="settings-language-row"><label for="local-language">'+t('language.ui')+
    '</label><select id="local-language">'+Object.entries({system:t('language.system'),...languages}).map(([code,name])=>
      '<option value="'+code+'" '+(choice===code?'selected':'')+'>'+name+'</option>').join('')+
    '</select></div><p class="helper">'+label('first')+'</p><button class="button" data-action="local-export">'+label('export')+
    '</button> <button class="button" data-action="local-import">'+label('import')+'</button> <button class="button" data-action="local-backup">'+label('backup')+'</button></section>';
}
export function chooseFiles(callback,archive=false){
  const input=document.createElement('input');
  input.type='file';input.multiple=!archive;
  if(archive)input.accept='.json';
  input.onchange=()=>{if(input.files.length)callback([...input.files]);};
  input.click();
}
export function encodeFile(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Could not read the original file.'));
    reader.onload=()=>resolve({filename:file.name,mime_type:file.type,base64:reader.result.split(',')[1]});
    reader.readAsDataURL(file);
  });
}
export async function saveFile(blob,name,nativeRequest,current){
  if(window.webkit?.messageHandlers?.tormie){
    const {base64}=await encodeFile(blob);
    if(!current())return;
    const result=await nativeRequest('saveOriginal',{base64,filename:name});
    if(result?.error)throw Error(result.error);
    return !!result?.ok;
  }else{
    const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download=name;
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);return true;
  }
}
export async function offerTransfer({api,current,account,toast,lang}){
  const {count,revision}=await api('local-transfer',{});
  if(!current()||!count)return;
  const {label}=localCopy(lang);
  const dialog=document.createElement('dialog');
  dialog.className='local-transfer';
  const title=document.createElement('h2');title.textContent=label('merge');title.id='transfer-title';
  dialog.setAttribute('aria-labelledby',title.id);
  const description=document.createElement('p');
  description.textContent=label('question').replace('{n}',count).replace('{email}',()=>account.email);
  dialog.append(title,description);
  for(const choice of ['later','separate','merge']){
    const button=document.createElement('button');button.type='button';
    button.className='button'+(choice==='merge'?' primary':'');button.textContent=label(choice);
    button.onclick=async()=>{
      if(choice==='later'||!current()){dialog.close();return;}
      dialog.querySelectorAll('button').forEach(node=>node.disabled=true);
      dialog.oncancel=event=>event.preventDefault();
      try{
        const result=await api('local-transfer',{choice,revision});
        if(current()&&choice==='merge')toast(label('done')+' · '+result.copied+'   '+label('skipped')+' · '+result.conflicts);
      }catch(error){if(current())toast(error.message);}
      finally{dialog.close();}
    };
    dialog.append(button);
  }
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);dialog.showModal();
}
