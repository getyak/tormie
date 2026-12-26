// The same pinned browser parser runs in Node acceptance and the local WebView.
const { default: MarkdownIt } = await import(typeof window === 'undefined' ? 'markdown-it/browser' : '/vendor/markdown-it/dist/browser/markdown-it.esm.min.mjs');
import { citationAttributes } from './card-citation-core.mjs';
function parser(breaks, linkify = false) {
  const md = new MarkdownIt({ html: false, breaks, linkify, typographer: false });
  const validate = md.validateLink;
  md.validateLink = value => validate(value) && /^(?:https?:\/\/|mailto:|#)/i.test(value);
  md.renderer.rules.softbreak = () => breaks ? '<br>' : ' ';
  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    const href = tokens[index].attrGet('href');
    if (href?.startsWith('#tormie-source/')) {
      const attributes = citationAttributes(href, env.sources || []);
      const close = tokens.slice(index + 1).find(token => token.type === 'link_close');
      if (!attributes) {
        if (close) close.tag = 'span';
        return '<span class="card-citation-unavailable">';
      }
      for (const [name, value] of Object.entries(attributes)) tokens[index].attrSet(name === 'className' ? 'class' : name, value);
      return self.renderToken(tokens, index, options);
    }
    tokens[index].attrSet('target', '_blank'); tokens[index].attrSet('rel', 'noopener noreferrer');
    return self.renderToken(tokens, index, options);
  };
  // Remote images never create an automatic request from a private record.
  md.renderer.rules.image = (tokens, index) => '<span class="markdown-image">Image: ' + md.utils.escapeHtml(tokens[index].content || 'attachment') + '</span>';
  md.core.ruler.after('inline', 'tormie_tasks', state => {
    for (let i = 2; i < state.tokens.length; i++) {
      const inline = state.tokens[i]; const item = state.tokens[i-2];
      if (inline.type !== 'inline' || item.type !== 'list_item_open' || inline.children?.[0]?.type !== 'text') continue;
      const first = inline.children[0]; const match = first.content.match(/^\[([ xX])\]\s+/); if (!match) continue;
      first.content = first.content.slice(match[0].length); item.attrJoin('class', 'task-list-item');
      const box = new state.Token('html_inline', '', 0);
      box.meta = { checked: match[1] !== ' ' };
      box.content = '<input class="markdown-task" type="checkbox" disabled tabindex="-1" aria-label="' + (match[1] === ' ' ? 'Not completed' : 'Completed') + '"' + (match[1] === ' ' ? '' : ' checked') + '> ';
      inline.children.unshift(box);
    }
  });
  const tableOpen = md.renderer.rules.table_open || ((tokens,index,options,env,self) => self.renderToken(tokens,index,options));
  md.renderer.rules.table_open = (...args) => '<div class="markdown-table">' + tableOpen(...args);
  md.renderer.rules.table_close = () => '</table></div>\n';
  return md;
}
const ordinary = parser(false); const authored = parser(true);
const note = parser(true, true);
const tooDeep = /^(?:[ \t]*>[ \t]*){20}/m;
// Canvas consumers need the same structure as the reader, without creating DOM
// nodes or resolving links, citations or embedded media.
export function markdownTokens(source, { isNote = false } = {}) {
  if (tooDeep.test(source)) return [];
  return (isNote ? note : authored).parse(source, {});
}
export function hasSingleLineListItem(source, line, marker) {
  // Source line maps distinguish list markers from numbered lines inside code.
  const tokens = [];
  ordinary.block.parse(source, ordinary, {}, tokens);
  const item = tokens.find(token => token.type === 'list_item_open' &&
    token.markup === marker && token.map[0] === line);
  // Blank separator lines can be included in the item map.
  return !!item && source.split('\n', item.map[1]).slice(line + 1).every(text => !text.trim());
}
// A deliberate extra blank line between top-level prose blocks is a chat
// break. Parse once so that code, nested lists and reference links keep their
// original Markdown semantics, including while the last paragraph is growing.
export function chatReplyMarkdown(text, sources) {
  if(!/\n[ \t\r]*\n[ \t\r]*\n/.test(text) || tooDeep.test(text))return markdown(text,{sources});
  const env={sources};
  const tokens=ordinary.parse(text,env);
  const breaks=[];
  let previous;
  for(const [index,token] of tokens.entries()){
    if(token.level!==0 || !token.map)continue;
    if(previous?.type==='paragraph_open' && token.type==='paragraph_open' &&
       token.map[0]-previous.map[1]>=2)breaks.push(index);
    previous=token;
  }
  const html=group=>ordinary.renderer.render(group,ordinary.options,env).trim().replace(/>\n</g,'><');
  if(!breaks.length)return html(tokens);
  let start=0;
  return [...breaks,tokens.length].map(end=>{
    const piece=html(tokens.slice(start,end));
    start=end;
    return '<div class="reply-piece">'+piece+'</div>';
  }).join('');
}

export function markdown(text, { preserveLineBreaks = false, sources = [] } = {}) {
  return render(preserveLineBreaks ? authored : ordinary, text, sources);
}
export function noteMarkdown(text) {
  return render(note, text, []);
}
function render(md, text, sources) {
  const source = String(text || '');
  // Keep pathological nesting visible instead of dropping text at the parser's limit.
  if (tooDeep.test(source)) return '<pre><code>' + ordinary.utils.escapeHtml(source) + '</code></pre>';
  return md.render(source, { sources }).trim().replace(/>\n</g, '><');
}
