import test from 'node:test';
import assert from 'node:assert/strict';
import {replyLanguage,requestLanguage,normalizeReplyLanguage,localized} from '../../server/reply-language.mjs';
import {previousMonthNotes} from '../../server/card-tools.mjs';
import {calendarCoverageNotice} from '../../server/scoped-notes-analysis.mjs';
import {emptyNotesReply} from '../../server/note-search-outcome.mjs';
import {prepareGroundedReply} from '../../server/note-grounding.mjs';
import {LIBRARY_CONNECTION_ID} from '../../packages/knowledge/library-tools.mjs';

const fakeStore = text => ({db:{prepare:()=>({get:()=>({text})})}});

test('reply language distinguishes Kana, Hangul, Han and Latin instead of treating any Han as Simplified Chinese',()=>{
 assert.equal(replyLanguage('量子バナナのテレポーテーションについてのノートはありますか？'),'ja');
 assert.equal(replyLanguage('這次搜尋沒有找到相關的個人筆記。'),'zh-Hant');
 assert.equal(replyLanguage('这次搜索没有找到相关的个人笔记。'),'zh-Hans');
 assert.equal(replyLanguage('What did I write?'),'en');
 assert.equal(replyLanguage('請幫我查 AI 相關的筆記'),'zh-Hant');
 assert.equal(replyLanguage('请帮我查 AI 相关的笔记'),'zh-Hans');
 assert.equal(replyLanguage('안녕하세요 노트를 찾아줘'),'ko');
 assert.equal(replyLanguage(''),'en');
 const wrapped='Tormie reply formatting (host guidance):\nReply in English.\n\nThe person’s current request (separate from source snapshots and host guidance):\nこのノートを要約してください。';
 assert.equal(requestLanguage(wrapped),'ja');
 assert.equal(normalizeReplyLanguage('zh-TW'),'zh-Hant');
 assert.equal(normalizeReplyLanguage('zh'),'zh-Hans');
 assert.equal(localized('ja',{en:'English','zh-Hans':'中文','zh-Hant':'繁體',ja:'日本語'}),'日本語');
 assert.equal(localized('fr',{en:'English',ja:'日本語'}),'English');
});

test('previous month Note summaries recognize Japanese and Traditional Chinese phrasing',()=>{
 const at=Date.parse('2026-12-20T00:00:00Z');
 const zhHans=previousMonthNotes('总结我上个月所有关于旅行的记录。','Asia/Tokyo',at);
 const zhHant=previousMonthNotes('總結我上個月所有關於旅行的筆記。','Asia/Tokyo',at);
 const ja=previousMonthNotes('先月の旅行に関するノートをすべて要約して','Asia/Tokyo',at);
 const jaPolite=previousMonthNotes('先月の旅行についてのノートをまとめてください','Asia/Tokyo',at);
 const en=previousMonthNotes('summarize all my travel notes from last month','Asia/Tokyo',at);
 for(const [result,q,language] of [[zhHans,'旅行','zh-Hans'],[zhHant,'旅行','zh-Hant'],[ja,'旅行','ja'],[jaPolite,'旅行','ja'],[en,'travel','en']]){
  assert.equal(result.scope.q,q);
  assert.equal(result.language,language);
  assert.equal(result.month,'2026-11');
 }
});

test('calendar coverage notices and clarification prompts follow the request language',()=>{
 const analysis=(language)=>({calendar:{language},coverage:{complete:false,inspected_records:3,matched_records:10}});
 assert.match(calendarCoverageNotice(analysis('ja')),/10 件中 3 件の一致するノート/);
 assert.match(calendarCoverageNotice(analysis('zh-Hant')),/已讀取 3 \/ 10 筆/);
 assert.match(calendarCoverageNotice(analysis('zh-Hans')),/已读取 3 \/ 10 条/);
 assert.match(calendarCoverageNotice(analysis('en')),/Reviewed 3 of 10/);
 const input=question=>({note_grounding:true,note_research:true,agent_id:'tormie',sources:[],
  tool_state:{requests:[{connection_id:LIBRARY_CONNECTION_ID,status:'complete',arguments:{question},result:{ambiguous:[{name:'Trip',candidates:[{qualifier:'A'},{qualifier:'B'}]}]}}]}});
 assert.match(prepareGroundedReply({store:fakeStore(''),user:'synthetic',input:input('先月の旅行はどれですか？'),text:'unused'}).text,/「Trip」に一致する項目が複数あります/);
 assert.match(prepareGroundedReply({store:fakeStore(''),user:'synthetic',input:input('这个旅行是什么？'),text:'unused'}).text,/有多个叫「Trip」的条目/);
 assert.match(prepareGroundedReply({store:fakeStore(''),user:'synthetic',input:input('這個旅行是什麼？'),text:'unused'}).text,/有多個叫「Trip」的條目/);
});

test('empty and unavailable Notes replies use the language of the person request',()=>{
 const input={message_id:'m'};
 assert.match(emptyNotesReply(fakeStore('量子バナナのノートはありますか？'),'synthetic',input,[]).text,/この検索では該当する個人ノートが見つかりませんでした/);
 assert.match(emptyNotesReply(fakeStore('這次搜尋有相關筆記嗎？'),'synthetic',input,[]).text,/這次搜尋沒有找到相關的個人筆記/);
 assert.match(emptyNotesReply(fakeStore('这次搜索有相关笔记吗？'),'synthetic',input,[]).text,/这次搜索没有找到相关的个人笔记/);
 const unavailable=prepareGroundedReply({store:fakeStore('このノートを探して'),user:'synthetic',
  input:{note_grounding:true,note_research:true,agent_id:'tormie',sources:[],message_id:'m'},text:'unused'});
 assert.equal(unavailable.receipt.state,'unavailable');
 assert.match(unavailable.text,/ノートを照会できませんでした/);
});
