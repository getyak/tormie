import {guides,reviewed,platforms} from '../../../packages/knowledge/product-guide.mjs';

const escape = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

export function renderDocs(html){
  const links=[], sections=[];
  for(const [key,guide] of Object.entries(guides)){
    links.push(`<a href="#${key}">${escape(guide.title)}</a>`);
    const rows=guide.platforms?.map(p=>`<div><dt><a href="${escape(p.url)}">${escape(p.name)} ↗</a></dt>
      <dd><strong>${escape(p.status)}</strong> ${escape(p.detail)}</dd></div>`).join('');
    const steps=guide.steps?.map(text=>`<li>${escape(text)}</li>`).join('');
    sections.push(`<section id="${key}" aria-labelledby="${key}-title">
      <h2 id="${key}-title"><a href="#${key}">${escape(guide.title)}</a></h2>
      <p>${escape(guide.intro)}</p>
      ${rows?`<dl>${rows}</dl>`:`<ol>${steps}</ol>`}
      ${guide.url?`<a class="more" href="${escape(guide.url)}">${escape(guide.link)} ↗</a>`:''}
    </section>`);
  }
  return html.replace('<!-- reviewed -->',`Last reviewed <time datetime="${reviewed}">${reviewed}</time>`)
    .replace('<!-- guide-links -->',links.join('\n')).replace('<!-- guide-sections -->',sections.join('\n'));
}

export function docsPages(){
  return {name:'tormie-docs',transformIndexHtml:{order:'pre',handler(html,ctx){
    if(ctx.filename.endsWith('/docs/index.html'))return renderDocs(html);
    if(ctx.filename.endsWith('/download/index.html')){
      for(const platform of platforms){
        html=html.replace(`<!-- status-${platform.id} -->`,escape(platform.status));
      }
      return html;
    }
  }}};
}
