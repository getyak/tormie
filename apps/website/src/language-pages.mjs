// Localized introductions. The full English story and policy pages keep explicit links.
const pages = {
  'zh-hans': {
    lang:'zh-Hans', name:'简体中文', title:'和你的笔记聊聊', open:'打开网页版',
    intro:'把语音、照片和随手写下的想法放在一起。问 Tormie 一个问题，再从回答回到当时的原文。',
    sample:'示例对话 · 虚构笔记与预设回复', question:'周末在京都拍点什么？',
    answer:'早上从巷口出发，先拍木门上的光，再去看咖啡馆开门，最后到河边拍跳石。',
    sources:'查看 3 条原始笔记', notes:['清晨，阳光刚好照到巷口那扇木门。','绿门咖啡馆每天八点开门。','河边的跳石，早上人少。'],
    privacy:'你可以选择是否启用 AI 和语音转写。转写后，原始录音仍然保留。',
    download:'下载', policy:'隐私政策', help:'支持', english:'以下页面为英文'
  },
  'zh-hant': {
    lang:'zh-Hant', name:'繁體中文', title:'和你的筆記聊聊', open:'開啟網頁版',
    intro:'把語音、照片和隨手記下的想法放在一起。問 Tormie 一個問題，再從回答回到當時的原文。',
    sample:'對話範例 · 虛構筆記與預寫回覆', question:'週末在京都拍些什麼？',
    answer:'早上從巷口出發，先拍木門上的光，再去看咖啡館開門，最後到河邊拍踏腳石。',
    sources:'查看 3 篇原始筆記', notes:['清晨，陽光剛好照到巷口那扇木門。','綠門咖啡館每天八點開門。','河邊的踏腳石，早上人少。'],
    privacy:'你可以選擇是否啟用 AI 和語音轉錄。轉錄後，原始錄音仍會保留。',
    download:'下載', policy:'隱私權政策', help:'支援', english:'以下頁面為英文'
  },
  ja: {
    lang:'ja', name:'日本語', title:'ノートに聞いてみよう', open:'Web 版を開く',
    intro:'音声メモも、写真も、ふと思いついたことも、一か所に。Tormie に質問すると、答えのもとになったノートをその場で開けます。',
    sample:'会話例 · 架空のノートと回答例を使用', question:'週末、京都で何を撮ろう？',
    answer:'朝の路地で木の扉に差す光を撮ってから、カフェの開店を待ちましょう。最後は川の飛び石を撮りに行くのはどうでしょう。',
    sources:'元のノートを3件見る', notes:['早朝、路地の入口の木の扉に光が差していた。','緑の扉のカフェは毎朝8時に開く。','川の飛び石は朝なら人が少ない。'],
    privacy:'AI と音声の文字起こしは任意です。文字起こしの後も元の録音は残ります。',
    download:'ダウンロード', policy:'プライバシーポリシー', help:'サポート', english:'以下は英語のページです'
  }
};
const routes = [['','en','English'],...Object.entries(pages).map(([path,p])=>[path+'/',p.lang,p.name])];
const links = routes.map(([path,lang])=>`<link rel="alternate" hreflang="${lang}" href="https://tormie.com/${path}">`).join('\n');
const navigation = routes.map(([path,lang,name])=>`<a href="/${path}" lang="${lang}" hreflang="${lang}">${name}</a>`).join(' · ');
function page(path,p){
  return `<!doctype html><html lang="${p.lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tormie · ${p.title}</title><meta name="description" content="${p.intro}">
<link rel="canonical" href="https://tormie.com/${path}/">${links}
<style>
body{color:#18251e;background:#fbf9f4;font:1rem/1.8 system-ui,sans-serif;margin:auto;padding:2rem 6vw;max-width:60rem}
header,footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:1rem}
header strong{font:600 1.6rem Georgia,serif}nav,footer,small{font-size:.88rem}a{color:#174832;text-underline-offset:.25em}
main{display:grid;grid-template-columns:1fr 1fr;gap:6%;align-items:center;margin:10vh 0}
section{min-width:0}h1{font:600 clamp(2rem,4vw,3.4rem)/1.35 system-ui;margin:0}h2{font-size:1.2rem}
p{margin:1rem 0}article{background:white;padding:clamp(1rem,3vw,2.5rem);border-radius:1rem;border:1px solid #dcded2}
summary{cursor:pointer;color:#174832}figure{margin:1rem 0}img{width:100%;border-radius:.5rem}
.action{display:inline-block;background:#174832;color:white;text-decoration:none;padding:.6rem 1.3rem;border-radius:2rem;margin:1rem 0}
footer{border-top:1px solid #dcded2;padding-top:1rem}small{color:#516154}
@media(max-width:760px){main{display:block;margin:3rem 0}article{margin-top:2rem}}
</style></head><body><header><strong>Tormie</strong><nav>${navigation}</nav></header>
<main><section><h1>${p.title}</h1><p>${p.intro}</p><a class="action" href="https://app.tormie.com/">${p.open}</a><p><small>${p.privacy}</small></p></section>
<article><small>${p.sample}</small><h2>${p.question}</h2><p>${p.answer}</p>
<img width="480" style="height:auto" src="/assets/photo-essay/river-sm.webp" alt="">
<details><summary>${p.sources}</summary>${p.notes.map((note,i)=>`<figure><img loading="lazy" src="/assets/photo-essay/${['light','cafe','river'][i]}-sm.webp" alt=""><figcaption>${note}</figcaption></figure>`).join('')}</details>
</article></main><footer>${p.english}<a href="/download/">${p.download}</a><a href="/privacy/">${p.policy}</a><a href="/support/">${p.help}</a></footer></body></html>`;
}
export function languagePages(){
  return {
    name:'tormie-language-pages',
    transformIndexHtml(html,ctx){
      if(ctx.path!=='/index.html'&&ctx.path!=='/')return html;
      return html.replace('</head>',links+'</head>').replace('<footer class="wrap home-footer">','<div class="wrap">'+navigation+'</div><footer class="wrap home-footer">');
    },
    configureServer(server){
      server.middlewares.use((req,res,next)=>{
        const match=/^\/(ja|zh-hans|zh-hant)\/(?:index.html)?$/.exec(req.url.split('?')[0]);
        if(!match)return next();
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.end(page(match[1],pages[match[1]]));
      });
    },
    generateBundle(){
      for(const [path,p] of Object.entries(pages))this.emitFile({type:'asset',fileName:path+'/index.html',source:page(path,p)});
    }
  };
}
