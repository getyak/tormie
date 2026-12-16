// Script-free snapshot suitable for unreviewed Tormie Library Pages.
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const number = n => n.toLocaleString('en-US');
const percentage = n => n == null ? '—' : (n*100).toFixed(2)+'%';
const css = `
*{box-sizing:border-box}
body{margin:0;background:#fff;color:#28372e;font:15px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1040px;padding:28px 38px 60px;margin:auto}
header,nav,.line,.facts{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}
header{border-bottom:1px solid #dce5dd;padding-bottom:16px}
header span,small,p,footer,.axis{color:#647469;font-size:13px}
h1{font-size:32px;margin:22px 0 0;letter-spacing:-1px}
h2{font-size:20px;margin:0}
p{margin:4px 0 14px}
nav{justify-content:flex-start;margin:20px 0 26px;gap:22px}
a{color:#376048;text-decoration:underline;text-underline-offset:5px;font-size:14px}
section{margin:28px 0 40px;scroll-margin-top:12px}
details{border-bottom:1px solid #edf1ed}
summary{list-style:none;cursor:pointer}
summary::-webkit-details-marker{display:none}
summary:hover,details[open]{background:#f3f7f1}
.row{display:grid;align-items:center;grid-template-columns:minmax(112px,1fr) 2.3fr 70px 70px 82px;gap:8px;text-align:right;padding:12px}
.axis{padding:5px 12px}
.label{display:flex;align-items:center;text-align:left;gap:9px;overflow-wrap:anywhere}
.label:before{content:"›";display:inline-block;color:#657866}
details[open] .label:before{transform:rotate(90deg)}
.chart{display:flex;gap:3px;height:24px;align-items:end}
.chart i{flex:1;border-radius:3px 3px 1px 1px;min-width:0;background:#548063}
.range{display:flex;justify-content:space-between;font-size:11px}
.facts{padding:2px 14px 12px 29px;justify-content:flex-start;gap:4px 22px;color:#415648;font-size:13px}
.series{padding:0 14px 14px 29px;display:flex;flex-wrap:wrap;gap:4px 16px}
.series span{white-space:nowrap;font-size:12px;color:#54755f}
.index summary{padding:12px 6px;color:#376048;font-weight:500}
.index summary:before{content:"+ ";display:inline-block;width:20px}
.index[open] summary:before{content:"− "}
.index p,.columns{margin:0;display:grid;grid-template-columns:1fr repeat(4,15%);text-align:right;gap:4px;padding:6px;color:#31483a;border-top:1px solid #e8eee7}
.index b,.columns b{text-align:left;overflow-wrap:anywhere}
.columns{font-size:12px;color:#647469}
footer{padding:16px 0;border-top:1px solid #dce5dd}
@media(max-width:670px){
main{padding:18px 15px 38px}h1{font-size:26px}nav{gap:13px}
.row{grid-template-columns:minmax(88px,1fr) 44px 46px 63px;padding:10px 6px;font-size:14px;gap:5px}
.chart,.range{grid-row:2;grid-column:1/-1}
.axis{font-size:12px;padding-bottom:4px}.facts,.series{padding-left:14px}
header{gap:4px}section{margin:22px 0 30px}
}
`;

function termIndex(terms) {
  if (!terms.length) return '';
  let html = '<section id="index"><h2>全部词条</h2><p>按笔记数排序，可用 ⌘F 或 Ctrl+F 搜索。部分浏览器需先展开分组。</p>';
  for (let i = 0; i < terms.length; i += 250) {
    const group = terms.slice(i, i+250);
    html += `<details class="index"><summary>第 ${number(i+1)}–${number(i+group.length)} 项　·　${number(group[0].notes)} 至 ${number(group.at(-1).notes)} 条笔记</summary>
      <div class="columns"><b>词语</b><span>次数</span><span>笔记</span><span>占比</span><span>月份数</span></div>`;
    for (const t of group) {
      html += `<p><b>${esc(t.term)}</b><span>${t.hits}</span><span>${t.notes}</span><span>${percentage(t.share)}</span><span>${t.activeMonths}</span></p>`;
    }
    html += '</details>';
    if (html.length > 2_000_000) return '';
  }
  return html + '</section>';
}

export function renderWordSpace(stats) {
  const { terms, totals, analyzed, today, timeZone, first, last } = stats;
  const calendar = [];
  if (first) {
    const date = new Date(first.slice(0,7)+'-01T00:00:00Z');
    while (date.toISOString().slice(0,7) <= last.slice(0,7)) {
      calendar.push(date.toISOString().slice(0,7));
      date.setUTCMonth(date.getUTCMonth()+1);
    }
  }
  const watched = terms.filter(t => t.method === 'watch');
  const candidates = terms.filter(t => t.notes >= stats.minNotes);
  const sections = [
    ['watch','关注的词','逐字匹配，不合并同音词。',watched],
    ['often','常提到的词','按提及笔记数排序。一条笔记重复多次，只计一条。',candidates.slice(0,60)],
    ['spanning','跨月出现','按出现月份数排序，同月数时优先展示提及天数较多的词。',
      [...candidates].sort((a,b)=>b.activeMonths-a.activeMonths || b.days-a.days).slice(0,30)],
    ['recent','最近增加',`最近 30 天（${totals.recent} 条）与此前 90 天（${totals.prior} 条）相比，按提及占比增幅排序。近期至少有 3 条。`,
      candidates.filter(t=>t.delta>0 && t.recent>=3).sort((a,b)=>b.delta-a.delta).slice(0,25)],
    ['phrases','短语候选','根据字的组合和前后文变化自动发现，可能包含姓名、固定搭配或断句误差。',
      candidates.filter(t=>t.method==='phrase').slice(0,40)]
  ].filter(group=>group[3].length);
  function row(t,open) {
    const peak = Math.max(1,...Object.values(t.months));
    const bars = calendar.map(month=>{
      const n=t.months[month] || 0;
      return `<i title="${month} · ${n} 条" style="height:${n?Math.max(12,Math.round(100*n/peak)):7}%${n?'':';background:#d8e3d9'}"></i>`;
    }).join('');
    const range = t.notes ? `${t.first} 至 ${t.last}` : '未找到完整写法';
    const series = calendar.filter(m=>t.months[m]).map(m=>`<span>${m} · ${t.months[m]} 条</span>`).join('');
    return `<details${open?' open':''}><summary class="row"><b class="label">${esc(t.term)}</b><span class="chart">${bars}</span><span>${number(t.hits)}</span><b>${number(t.notes)}</b><span>${percentage(t.share)}</span></summary>
      <div class="facts"><span>${range}</span><span>${t.days} 天 · ${t.activeMonths} 个月</span><span>近 30 天 ${t.recent} 条 · 此前 90 天 ${t.prior} 条</span>${t.delta===null?'':'<span>占比变化 '+(t.delta>0?'+':'')+(100*t.delta).toFixed(2)+' 个百分点</span>'}</div>
      ${series?'<div class="series">'+series+'</div>':''}</details>`;
  }
  const report = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Words · Tormie Library</title><style>${css}</style>
  <main id="top"><header><b>Tormie　/　Library　/　Words</b><span>私人快照　${today} · ${esc(timeZone)}</span></header>
  <h1>笔记里反复出现的词</h1>
  <p>${first?first+' 至 '+last+'　·　':''}共 ${number(totals.visible)} 条笔记，统计了 ${number(totals.written)} 条正文与 ${number(totals.transcripts)} 条已有转写，另有 ${number(totals.empty)} 条无文字。</p>
  <nav>${sections.map(([id,title])=>`<a href="#${id}">${title}</a>`).join('')}<!--index-link--></nav>
  <p>占比按 ${number(analyzed)} 条有文字的笔记计算。每根柱代表一个月，柱高按该词自己的最高月份缩放。展开可看逐月条数。</p>
  ${sections.map(([id,title,desc,items])=>`<section id="${id}"><div class="line"><h2>${title}</h2><small>${items.length} 个</small></div>
    <p>${desc}</p><div class="row axis"><span style="text-align:left">词语</span><span class="range"><span>${calendar[0]??''}</span><span>${calendar.at(-1)??''}</span></span><span>次数</span><span>笔记</span><span>占比</span></div>
    ${items.map(t=>row(t,id==='watch')).join('')}</section>`).join('')}
  <!--index-content--><footer>按记录日期统计，含导入笔记。正文优先，同一条的转写不重复计入。中文按连续字串计数，英文忽略大小写，网址和邮箱不参与。自动发现至少出现在 ${stats.minNotes} 条笔记中的候选词，榜单只展示其中一部分。相同写法可能有不同含义。此快照不会随笔记编辑或删除自动更新。　<a href="#top">回到顶部</a></footer></main></html>`;
  const index = termIndex(terms);
  if (!index || report.length + index.length + 50 > 2_000_000) return report;
  return report.replace('<!--index-link-->','<a href="#index">全部词条</a>').replace('<!--index-content-->',()=>index);

}

// Each term begins with a Han or Latin letter. Export aggregates only.
export function wordTable(stats) {
  const months = [...new Set(stats.terms.flatMap(t => Object.keys(t.months)))].sort();
  const rows = [['词语','来源','出现次数','提及笔记数','笔记占比','天数','月份数','首次','最近','近30天笔记数','此前90天笔记数',...months]];
  const method = { watch:'指定', phrase:'候选短语', word:'分词' };
  for (const t of stats.terms) {
    if (!/^[\p{Script=Han}\p{Script=Latin}][\p{Script=Han}\p{Script=Latin}\p{M}\d]*$/u.test(t.term))
      throw new Error('Invalid term.');
    rows.push([t.term, method[t.method], t.hits, t.notes, percentage(t.share), t.days,
      t.activeMonths, t.first, t.last, t.recent, t.prior, ...months.map(m => t.months[m] || 0)]);
  }
  return '\uFEFF' + rows.map(row => row.join(',')).join('\r\n') + '\r\n';
}
