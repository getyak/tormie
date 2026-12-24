// Connected services and web retrieval describe their tools in English, so a
// Chinese request has to be bridged to the words those descriptions actually
// use. Expansion is additive and local: the original tokens still match tools
// that describe themselves in Chinese, and no request text leaves the process.
const concepts = [
  [/搜索|检索|查找|查询|搜一下|搜一搜|找一下|找找|查一下|查一查|查查/u, ['search', 'find', 'query', 'lookup']],
  [/列出|列表|全部|所有|遍历|有哪些|清单/u, ['list', 'all']],
  [/读取|读一下|查看|打开|翻看|看一下/u, ['read', 'get', 'view', 'open']],
  [/新建|创建|添加|新增|写一篇/u, ['create', 'add', 'new']],
  [/更新|修改|编辑|改一下/u, ['update', 'edit', 'modify']],
  [/删除|移除|删掉/u, ['delete', 'remove']],
  [/发送|发给|寄出|发个|发条|发一条/u, ['send', 'message']],
  [/回复|答复/u, ['reply', 'respond']],
  [/笔记|卡片|(?<!聊天|对话|会话|历史|通话|语音|邮件|消息|会议|电话|短信|浏览|访问|操作|变更|审批|登录|交易|订单|消费|搜索)记录|备忘/u, ['note', 'notes', 'card', 'record', 'memo']],
  [/文档|文件|资料/u, ['document', 'doc', 'file']],
  [/上传|附件|传到/u, ['upload', 'attach', 'attachment']],
  [/页面|网页/u, ['page', 'webpage']],
  [/邮件|邮箱|信件/u, ['email', 'mail', 'message']],
  [/聊天|对话|会话/u, ['chat', 'conversation']],
  // "消息" on its own names an incoming message, which is read rather than
  // sent, so it reaches the message tools only next to a reading word. An
  // explicit hand-over already expands to the send word above.
  [/(?:读|看|查|列出|找|搜索|翻|回顾|检索).{0,6}消息|消息.{0,4}(?:列表|有哪些|内容)/u, ['message', 'messages']],
  [/问题|议题|工单|缺陷/u, ['issue', 'ticket', 'bug']],
  [/任务|待办|事项/u, ['task', 'todo', 'issue']],
  [/项目|工程/u, ['project']],
  [/日历|日程|会议|安排/u, ['calendar', 'event', 'meeting', 'schedule']],
  [/仓库|代码库|源码/u, ['repository', 'repo', 'code']],
  [/代码|编程/u, ['code']],
  [/提交|推送/u, ['commit', 'push']],
  [/分支/u, ['branch']],
  [/合并请求|拉取请求/u, ['pull request']],
  [/图片|照片|图像|截图/u, ['image', 'photo', 'picture', 'screenshot']],
  [/视频|影片/u, ['video']],
  [/数据库|数据表|表格|工作表/u, ['database', 'table', 'sheet', 'sql']],
  [/联系人|通讯录|同事|成员/u, ['contact', 'people', 'member', 'user']],
  [/统计|数量|多少|总数/u, ['count', 'stats', 'statistics', 'total']],
  [/计算|运算|算一下|算个|算数|算算/u, ['calculate', 'compute', 'eval']],
  [/翻译/u, ['translate', 'translation']],
  [/语音|朗读|配音|播报|发声|读出来|读给我听|念出来|念给我听|文字转语音/u, ['speech', 'voice', 'audio', 'tts', 'narrate', 'aloud', 'speak']],
  [/摘要|总结|概括/u, ['summarize', 'summary']],
  [/联网|上网|互联网|网上|在线|网络上/u, ['web', 'internet', 'online']],
  [/抓取|爬取/u, ['fetch', 'crawl', 'scrape']],
  [/网址|链接|地址/u, ['url', 'link']],
  [/知识库|知识|维基/u, ['knowledge', 'wiki', 'docs']],
  [/评论|留言|留个言|留条言/u, ['comment']],
  [/审批|批准|审核/u, ['approve', 'approval', 'review']],
  [/新闻|资讯/u, ['news']],
  [/天气/u, ['weather']],
  [/地图|位置|路线|导航/u, ['map', 'location', 'route', 'place']],
  [/订单/u, ['order']],
  [/发票/u, ['invoice']],
  [/客户/u, ['customer', 'client']],
  [/报告|报表/u, ['report']],
];

// Web retrieval sends the request to an external provider, so the generic
// verbs this bridge adds for connected services must never manufacture an
// external intent on their own. A Han request reaches the web tools only when
// it names the public web itself; a request without Han script keeps the
// existing English ranking exactly.
// "公开" and "外部" only name the public web when a network word follows:
// a public course or an external drive is not the web, while an external
// site or the open network is.
const publicWeb = /联网|上网|互联网|网上|网络上|网页|抓取|爬取|新闻|资讯|天气|公开(?:网络|网)|外部(?:网络|网|网站|站点)|外网|公网/u;
const publicWebLatin = /\b(?:web|internet|online|news|weather|website|webpage)\b/iu;
// An address only names the public web when the request also wants what it
// holds. Saving or sharing a link is not a web request, and neither is an
// external drive or a public course; a link, a web address and a URL are the
// same thing here.
const linkContent = /抓取|爬取|打开|读取|读一下|内容|写了什么|看看/u;
const linkWord = /链接|网址|\b(?:urls?|links?)\b/iu;
// A request without Han script keeps the existing English ranking exactly.
// The Chinese gate is deliberately not mirrored onto English: the reviewed
// product flows reach public search and web transfer through English requests,
// so gating them would remove tools those flows depend on.
export function allowsPublicWeb(query) {
  if (typeof query !== 'string') return false;
  if (!/\p{Script=Han}/u.test(query)) return true;
  return publicWeb.test(query) || (linkWord.test(query) && linkContent.test(query)) || publicWebLatin.test(query);
}

// A request without Han script keeps the original tokenization exactly, so
// English discovery and its existing ranking stay unchanged.
export function queryTerms(query, { limit = 20, expansionLimit = 20 } = {}) {
  if (typeof query !== 'string') return [];
  const text = query.toLowerCase();
  const words = text.match(/[\p{L}\p{N}_-]+/gu)?.slice(0, limit) || [];
  if (!/\p{Script=Han}/u.test(text)) return words;
  const expanded = [];
  for (const [pattern, terms] of concepts) {
    if (!pattern.test(text)) continue;
    for (const term of terms) if (!words.includes(term) && !expanded.includes(term)) expanded.push(term);
  }
  return [...words, ...expanded.slice(0, expansionLimit)];
}
