// Ranking is not authorization. Build the visible subset from an already
// authorized catalog. The runner rechecks permissions at dispatch and resume.
const core = ['tormie_notes_search','tormie_notes_read','tormie_notes_stats'];
const web = ['web_search','web_fetch'];
export const webNames = new Set(web);

export function exposure(input) {
  const scene = input.proactive ? 'capture' :
    input.note_research ? 'search' :
    input.context_anchor || input.card_reflection ? 'card' : 'chat';
  const first = new Set([...core,...web]);
  if(scene!=='chat'||input.sources?.length||input.selected_sources?.length)first.add('tormie_notes_related');
  if(scene==='search'){
    first.add('tormie_notes_on_date');
    first.add('tormie_notes_list');
    first.add('tormie_notes_word_links');
  }
  // Result packets already carry exact evidence. Keep expansion on demand.
  if(input.interactive_search && input.note_research_scope && input.note_research_scope.mode!=='question')
    return {scene,first:new Set(web)};
  const granted=input.card_tool_grant?.tools||[];
  if(!granted.includes('tormie_notes_search')){
    first.add('tormie_notes_list');
    for(const n of granted)if(n.startsWith('tormie_notes_word'))first.add(n);
  }
  return {scene,first};
}

// Local definitions, unlike connector operations, are routed by name. Keep
// their current schemas in the runner instead of persisting a second grant.
export function localCategory(name){
  if(name==='tormie_contacts_search'||name==='tormie_contacts_related'||name==='tormie_contact_propose')return 'contacts';
  if(name==='tormie_personal_memory_propose')return 'personal';
  if(name==='tormie_places_summary')return 'places';
  if(name==='tormie_reminder_propose')return 'reminders';
  if(name==='tormie_help')return 'product';
  if(name.startsWith('tormie_connection'))return 'setup';
  if(name.startsWith('tormie_page_'))return 'pages';
  if(name.startsWith('tormie_collection_') && name!=='tormie_collection_save')return 'collections';
  if(name==='tormie_library_recall')return 'library';
  if(name==='tormie_agent_workspace')return 'workspace';
  if(name==='tormie_create_note'||name==='tormie_edit_note')return 'notes';
}

const aliases = {
  product:/\b(?:tormie|platforms?|clients?|compatibility|downloads?|testflight|flomo|product help|capabilities|supported devices|what can you do|how (?:can|do) i (?:import|sync|connect)|can you (?:access|read) my)\b|支持.{0,14}(端|设备|平台|系统)|你(?:现在|目前)?(?:能做什么|有什么功能|能访问|能读取|能用哪些工具)|(?:哪些|几个|多少个)(?:端|平台|设备)|(?:如何|怎么)(?:导入|同步|连接)|(?:安卓|Android|Windows|macOS|iPhone|Linux).{0,10}(?:版|支持|能用|下载)|客户端|产品文档|使用指南|怎么下载|怎么安装|支援.{0,14}(端|平台|裝置)|対応端末|対応機種/iu,
  setup:/\b(?:mcp|connect|connector|connections?|setup|set up|install)\b|连接|配置|接入/iu,
  pages:/\b(?:pages?|spaces?|documents?)\b|文档|页面/iu,
  contacts:/\b(?:contacts?|address book|people|phone number|business card)\b|联系人|聯絡人|通讯录|通訊錄|记住.{0,15}(?:朋友|同事|喜欢|关系)|人脉|名片|人物|連絡先|备注|備註/iu,
  collections:/\b(?:collections?|films?|movies?|books?|watchlist|reading list|film diary|book diary|watched|watching)\b|收藏|合集|电影|影片|书籍|书影音|书单|片单|想看|看过|读过|在读|想读|观影|读书|追剧/iu,
  personal:/\b(?:remember (?:that|this|to|my)|keep in mind|personal memory|for later)\b|记住|记一下我|帮我记住|记得我|以后都|别再忘/iu,
  places:/\b(?:places?|locations?|where (?:did|have|was|were) i|visited)\b|地点|地點|位置|去过|在哪些地方|去过哪/iu,
  reminders:/\b(?:remind|reminders?|notify me|nudge me)\b|提醒|通知我|叫我|到点告诉我/iu,
  workspace:/workspace|工作空间|工作区/iu,
  library:/library|资料库|知识库/iu
};
export function localMatches(name,namespace,query){
  const group=localCategory(name);
  if(!group)return false;
  if(namespace)return group===namespace && (!query || name.includes(query) || aliases[group]?.test(query));
  return name===query || aliases[group]?.test(query) ||
    (name==='tormie_create_note' && /(?:create|save|write).*note|新建笔记|保存笔记/iu.test(query));
}

export const recallGuide = [
  'Decide what would help with this fragment and what missing evidence could change the reply. It may stand on its own.',
  'Choose events, names, actions or wording from that stage of life. Try earlier and later periods separately. Verify passages, counterexamples and corrections.',
  'Shared mood, common words and recency alone are weak. Distinguish capture time, event time and current views. Never infer age or continuity from gaps or send private clues to the web.'
].join(' ');
