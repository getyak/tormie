import { test } from 'node:test';
import assert from 'node:assert/strict';

const module = await import('../../apps/web/share-core.mjs').catch(() => ({}));
test('share colophons use only selected source metadata and no fabricated dates or totals', () => {
  const document = module.noteDocument('Synthetic', { date: '2026-11-14T02:30:00Z' });
  const options = { showsDate: true, showsTime: true, showsCount: true };
  const metadata = module.shareMetadata(document, options);
  assert.match(metadata, /2026/);
  assert.match(metadata, /\d{2}:\d{2}/);
  assert.match(metadata, /1 record/);
  assert.equal(module.shareMetadata({ ...document, date: undefined }, options), '1 record');
  assert.equal(module.shareMetadata({ ...document, date: 'invalid' }, { showsDate: true, showsTime: true }), '');
  const conversation = module.conversationDocument([{id:'one',role:'user',text:'One'},{id:'two',role:'assistant',text:'Two'},{id:'hidden',role:'user',text:'Private'}],new Set(['one','two']));
  assert.equal(module.shareMetadata(conversation, { showsCount: true }), '2 messages');
  assert.equal(module.documentText(document), 'Synthetic');
});
test('font and alignment are independent of theme, and metadata reflows into a small footer', () => {
  const document = module.noteDocument('Synthetic words', { date:'2026-11-14T02:30:00Z' });
  const geometry = module.cardSettings({style:'midnight',font:'cursive',alignment:'center',showsCount:true},document);
  assert.equal(geometry.style.paper, '#28303b');
  assert.match(geometry.font, /Tormie Cursive/);
  assert.equal(geometry.alignment, 'center');
  assert.ok(geometry.footerHeight < 250);
  for(const options of [{}, {showsSignature:false}, {showsDate:true,showsTime:true,showsCount:true}, {font:'serif',alignment:'right'}]) {
    const pages=module.layoutCards(document,options,text=>text.length*24);
    assert.ok(pages.every(page=>page.lines.every(line=>line.y+line.height<=page.geometry.height-page.geometry.footerHeight)));
  }
});
test('shared conversation cards retain the actual historical assistant author', () => {
  const doc=module.conversationDocument([{id:'a',role:'assistant',agent_id:'synthetic-pi',agent_name:'Pi',text:'Synthetic Pi reply'},{id:'b',role:'assistant',agent_id:'synthetic-codex',agent_name:'Codex',text:'Synthetic Codex reply'},{id:'c',role:'assistant',agent_id:'unknown',text:'Synthetic unnamed reply'}],new Set(['a','b','c']));
  assert.deepEqual(doc.blocks.map(block=>block.author),['Pi','Codex','Agent']);
});
test('sharing selects only requested saved message bodies in display order', () => {
  assert.equal(typeof module.conversationDocument, 'function');
  const messages = [
    { id: 'a', role: 'user', text: '  Synthetic original\n👩🏽‍🚀 中文  ' },
    { id: 'b', role: 'assistant', text: '**Synthetic reply**', sources: [{ quote: 'PRIVATE', assets: [{ filename: 'PRIVATE.png' }] }] },
    { id: 'c', role: 'user', text: 'PRIVATE' },
  ];
  const doc = module.conversationDocument(messages, new Set(['b', 'a']));
  assert.deepEqual(doc.blocks.map(b => b.text), [messages[0].text, messages[1].text]);
  assert.deepEqual(doc.blocks.map(b => b.author), ['You', 'Tormie']);
  assert.ok(!JSON.stringify(doc).includes('PRIVATE'));
  assert.equal(module.conversationDocument(messages, new Set()).blocks.length, 0);
});
test('measured pagination preserves every grapheme, blank line and long token', () => {
  assert.equal(typeof module.layoutCards, 'function');
  const text = '  Synthetic 中文\n\n' + '👩🏽‍🚀é长'.repeat(300) + '\n' + 'unbrokentoken'.repeat(150) + '\n  ';
  const blocks = [{ text, author: 'You' }, { text: 'Second message', author: 'Tormie' }];
  const pages = module.layoutCards({ kind: 'conversation', blocks }, { format: 'square', textSize: 48 }, s => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].length * 24);
  assert.ok(pages.length > 2);
  for (const [i, block] of blocks.entries()) {
    assert.equal(pages.flatMap(p => p.lines).filter(l => l.block === i).map(l => l.raw).join(''), block.text);
  }
  assert.ok(pages.every(p => p.lines.length > 0 && p.lines.every(l => l.y + l.height <= p.geometry.height - p.geometry.footerHeight)));
  assert.equal(module.SHARE_STYLES.length, 8);
  assert.equal(module.SHARE_FORMATS.length, 4);
});
test('a short note uses the card space as a composition', () => {
  const document = module.noteDocument('A synthetic short thought.');
  const pages = module.layoutCards(document, { format: 'portrait', textSize: 44 }, value => value.length * 22);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].lines[0].y > 96, 'short words sit in the open page without a decorative title');
  const fitted = module.layoutCards(document, { format: 'auto' }, value => value.length * 24);
  assert.ok(fitted[0].geometry.height === 1080);
  assert.equal(fitted[0].geometry.fontSize, 72);
});

test('the shared synthetic contract excludes internal roles and keeps exact selected words', async () => {
  const { readFile } = await import('node:fs/promises');
  const fixture = JSON.parse(await readFile(new URL('../fixtures/share-contract.json', import.meta.url)));
  const document = module.conversationDocument(fixture.messages, new Set(fixture.selected));
  assert.equal(module.documentText(document), fixture.expectedText);
  for (const format of fixture.formats) for (const style of fixture.styles) {
    const geometry = module.cardSettings({ format: format.id, style });
    assert.equal(geometry.width, 1080); assert.equal(geometry.height, format.height);
    const pages = module.layoutCards(document, { format: format.id, style }, text => text.length * 22);
    assert.equal(pages.flatMap(page => page.lines).filter(line => line.block === 0).map(line => line.raw).join(''), fixture.messages[0].text);
  }
});

test('Chinese punctuation wraps with its sentence and exact originals survive pagination', () => {
  const text = '今天去散步，看见一棵树。它的叶子很绿，风吹过来，才发现夏天还没有走远。';
  const lines = module.wrapText(text, 200, value => Array.from(value).length * 20);
  assert.equal(lines.map(line => line.raw).join(''), text);
  assert.ok(lines.every(line => !/^[，。！？；：、）】》」』]/u.test(line.text)));
  assert.ok(lines.every(line => Array.from(line.text).length <= 10));
});

test('mixed Chinese and Latin share text wraps at the last fitting boundary', () => {
  const text = '今天和朋友沿着海岸散步， ego 随后被风吹散，大家继续沿着海岸往前走。\r\n\r\n把地图交给Alex再往前走。';
  const measure = value => Array.from(value).reduce((width, char) => width + (/^[\p{ASCII}]$/u.test(char) ? 1 : 2), 0);
  const lines = module.wrapText(text, 28, measure);
  assert.equal(lines[0].text, '今天和朋友沿着海岸散步， ego');
  assert.ok(lines.every(line => measure(line.text) <= 28));
  assert.equal(lines.filter(line => !line.text).length, 1);
  assert.equal(lines.map(line => line.raw).join(''), text);

  const mixed = module.wrapText('今天出去散步Alex随后跟上我们。', 15, measure);
  assert.equal(mixed[0].text, '今天出去散步');
  assert.match(mixed[1].text, /^Alex/u);

  const tail = module.wrapText('今天出去Alex找到。', 12, measure);
  assert.deepEqual(tail.map(line => line.text), ['今天出去', 'Alex找到。']);
  assert.ok(tail.every(line => measure(line.text) <= 12));
});

test('note cards keep a numbered item with its body and preserve the original text', () => {
  const text = '1.查看地图\r\n2. 记录天气\r\n3.\r\n   沿着山间的小路步行看到很多不同颜色的花和树\r\n\r\n4.';
  const document = module.noteDocument(text);
  const measure = value => Array.from(value).length * 48;
  const pages = module.layoutCards(document, { style: 'paper', format: 'square', textSize: 72 }, measure);
  const lines = pages.flatMap(page => page.lines);
  assert.equal(module.documentText(document), text);
  assert.equal(lines.map(line => line.raw).join(''), text);
  assert.deepEqual(lines.slice(0, 2).map(line => line.text), ['1. 查看地图', '2. 记录天气']);
  assert.match(lines[2].text, /^3\. 沿着/u);
  assert.equal(lines[3].indent, measure('3. '));
  assert.equal(lines.at(-1).text, '4.');
  for (const page of pages) {
    for (const line of page.lines) assert.ok(measure(line.text) + (line.indent || 0) <= page.geometry.contentWidth);
  }

  const separate = '版本 1.23\n1.23 米\n2.\n\n独立段落\n';
  const separateLines = module.layoutCards(module.noteDocument(separate), { style: 'paper' }, measure)[0].lines;
  assert.deepEqual(separateLines.map(line => line.text), separate.split('\n'));
});

test('selected record photos retain order and aspect ratios without source URLs or filenames', () => {
  const doc = module.noteDocument('照片旁的一句话。', { assets: [
    { id: 'one', mime_type: 'image/png', filename: 'PRIVATE', url: 'https://private.invalid' },
    { id: 'audio', mime_type: 'audio/mp4' }, { id: 'two', mime_type: 'image/jpeg' },
  ] });
  assert.ok(!JSON.stringify(doc).includes('PRIVATE') && !JSON.stringify(doc).includes('private.invalid'));
  Object.assign(doc.blocks[0].images[0], { bitmap: {}, width: 1200, height: 600 });
  Object.assign(doc.blocks[0].images[1], { bitmap: {}, width: 600, height: 1200 });
  const pages = module.layoutCards(doc, { format: 'auto' }, value => value.length * 56);
  const images = pages.flatMap(page => page.images);
  assert.deepEqual(images.map(image => image.id), ['one', 'two']);
  assert.equal(images[0].width / images[0].height, 2);
  assert.equal(images[1].width / images[1].height, .5);
  assert.ok(pages.every(page => [...page.images, ...page.lines].every(item => item.y + item.height <= page.geometry.height - page.geometry.footerHeight)));
  assert.equal(module.layoutCards(doc, { includesImages: false }, value => value.length * 56).flatMap(page => page.images).length, 0);
});


test('automatic cards grow with long content and only continue at the bitmap budget', () => {
  const text = '今天沿着河边散步，慢慢记下看见的事情。'.repeat(90);
  const document = module.noteDocument(text);
  const measure = value => Array.from(value).length * 48;
  const pages = module.layoutCards(document, { format: 'auto' }, measure);
  assert.equal(pages.length, 1);
  assert.ok(pages[0].geometry.height > 1920);
  assert.equal(pages[0].lines.map(line => line.raw).join(''), text);
  const huge = text.repeat(10);
  const continued = module.layoutCards(module.noteDocument(huge), { format: 'auto' }, measure);
  assert.ok(continued.length > 1);
  assert.ok(continued.every(page => page.geometry.height <= 12000));
  assert.equal(continued.flatMap(page => page.lines).map(line => line.raw).join(''), huge);
});

test('journey is authoritative, independently configurable and calendar-based', () => {
  const stats={total:5019,first_captured_at:'2026-03-07T23:00:00-05:00',as_of:'2026-03-09T01:00:00-04:00'};
  assert.equal(module.shareJourney(stats,{showsNotes:true,showsDays:true},'America/New_York'),'5,019 NOTES · 3 DAYS');
  assert.equal(module.shareJourney(stats,{showsNotes:true}),'5,019 NOTES');
  assert.equal(module.shareJourney({...stats,total:1},{showsNotes:true}),'1 NOTE');
  assert.equal(module.shareJourney({...stats,first_captured_at:stats.as_of},{showsDays:true}),'1 DAY');
  assert.equal(module.shareJourney(stats,{}),'');
  for(const total of [-1,1.5,'5019',null,Number.MAX_SAFE_INTEGER+1])assert.equal(module.shareJourney({...stats,total},{showsNotes:true,showsDays:true}),'');
  for(const first_captured_at of [null,'invalid','2030-01-01T00:00:00Z'])assert.equal(module.shareJourney({...stats,first_captured_at},{showsNotes:true,showsDays:true}),'5,019 NOTES');
  assert.equal(module.shareJourney(null,{showsNotes:true,showsDays:true}),'');
});

test('every theme reserves all enabled colophon rows without losing original pagination',()=>{
  const body='Synthetic original words. '.repeat(80),doc=module.noteDocument(body);
  for(const style of module.SHARE_STYLES) for(let mask=0;mask<16;mask++) {
    const options={style:style.id,format:'square',showsName:!!(mask&1),showsNotes:!!(mask&2),showsDays:!!(mask&4),showsSignature:!!(mask&8),showsDate:true,showsTime:true,showsCount:true};
    const pages=module.layoutCards(doc,options,text=>text.length*24);
    assert.equal(pages.flatMap(page=>page.lines).map(line=>line.raw).join(''),body);
    assert.ok(pages.every(page=>page.lines.every(line=>line.y+line.height<=page.geometry.bottom)));
    assert.ok(['center','left','split'].includes(module.shareFooterLayout(style.id)));
  }
  assert.equal(module.shareDisplayName('  Synthetic\nwriter  '),'Synthetic writer');
  assert.equal(module.shareDisplayName('👩🏽‍🚀'.repeat(50)),'👩🏽‍🚀'.repeat(40));
  assert.equal(module.shareJourney({total:0,first_captured_at:null,as_of:'invalid'},{showsNotes:true,showsDays:true}),'0 NOTES');
});

test('Margin uses a paper edge and compact bilingual layout without changing the note', async () => {
  const { renderCard } = await import('../../apps/web/share-studio.mjs');
  const source = '雨停以后。\n\nThe street was quiet.\n\n灯亮了。';
  const document = module.noteDocument(source);
  const options = { style: 'journal', showsSignature: false };
  const pages = module.layoutCards(document, options, text => [...text].length * 32);
  const [page] = pages;
  assert.equal(pages.length, 1);
  assert.equal(page.lines.map(line => line.raw).join(''), source);
  assert.equal(page.geometry.left, 112);
  assert.equal(page.geometry.contentWidth, 856);
  assert.equal(page.geometry.height, 720);
  const fills = [];
  const canvas = { getContext: () => ({ fillRect: (...rect) => fills.push(rect), fillText() {} }) };
  renderCard(canvas, document, options, pages, 0);
  assert.deepEqual(fills, [[0, 0, 1080, 720], [0, 0, 1080, 8]]);
});

test('photo-count and text-length combinations keep every selected original and every line in view', () => {
  const sources = [
    '河边的薄冰化了。', '路过河边，冰面反着光，树影投在旧石桥上。'.repeat(7),
    '路过河边，冰面反着光，树影投在旧石桥上。\n\n'.repeat(30)
  ];
  const sizes = [[640, 1060], [650, 1040], [1400, 530], [680, 900], [1080, 1080], [720, 1500]];
  for (const [index, text] of sources.entries()) {
    for (const count of [1, 2, 3, 6]) {
      const assets = sizes.slice(0, count).map((_, slot) => ({ id: 'photo-' + slot, mime_type: 'image/png' }));
      const document = module.noteDocument(text, { assets });
      document.blocks[0].images.forEach((image, slot) => {
        const [width, height] = sizes[slot];
        Object.assign(image, { bitmap: {}, width, height });
      });
      for (const format of ['auto', 'square', 'portrait', 'story']) {
        const pages = module.layoutCards(document, { format }, value => [...value].length * 48);
        assert.equal(pages.flatMap(page => page.lines).map(line => line.raw).join(''), text);
        assert.deepEqual(pages.flatMap(page => page.images).map(image => image.id), assets.map(asset => asset.id));
        for (const page of pages) {
          for (const image of page.images) {
            assert.ok(image.x >= page.geometry.left && image.x + image.width <= page.geometry.left + page.geometry.contentWidth + 1);
            assert.ok(image.y + image.height <= page.geometry.bottom);
          }
          for (const line of page.lines) {
            assert.ok(line.y + line.height <= page.geometry.bottom);
            assert.ok(page.images.every(image => line.y + line.height <= image.y || line.y >= image.y + image.height));
          }
        }
        if (index === 0) assert.ok(pages[0].images[0].y < pages[0].lines[0].y);
        else assert.ok(!pages[0].images.length || pages[0].lines[0].y < pages[0].images[0].y);
        if (count >= 2 && count % 2 === 0 && index !== 2) {
          const images = pages.flatMap(page => page.images);
          assert.equal(images[0].y, images[1].y, 'Consecutive portraits can share one row');
        }
      }
    }
  }
});

test('share cards compose Markdown from visible runs while keeping exact source for copying', () => {
  const source = [
    '**Proactivity 一些思考**', '', '把 **重点** 留给 *明天* 和 ~~昨天~~。', '',
    '## 细节', '> 读 [说明](https://example.invalid/private-path)', '',
    '- [x] 记录', '- [ ] 再读', '', '![一张照片](https://example.invalid/private-image)',
    '', '~~~', '**literal**', '~~~', '', '| A | B |', '| --- | --- |', '| 一 | 二 |',
  ].join('\r\n');
  const doc = module.noteDocument(source);
  const pages = module.layoutCards(doc, { style: 'paper' }, text => text.length * 24);
  const lines = pages.flatMap(page => page.lines);
  assert.equal(module.documentText(doc), source);
  assert.equal(lines.map(line => line.raw).join(''), source);
  assert.equal(lines[0].text, 'Proactivity 一些思考');
  assert.ok(lines[0].size > lines[2].size && lines[2].size > lines[1].size);
  assert.match(lines[0].runs[0].font, /700 /);
  assert.equal(lines[1].text, '把 重点 留给 明天 和 昨天。');
  assert.deepEqual(lines[1].runs.filter(r => r.bold).map(r => r.text), ['重点']);
  assert.ok(lines[1].runs.some(r => r.italic && r.text === '明天'));
  assert.ok(lines[1].runs.some(r => r.strike && r.text === '昨天'));
  assert.ok(lines[3].quote && lines[3].runs.some(r => r.link && r.text === '说明'));
  assert.deepEqual(lines.slice(4, 7).map(line => line.text), ['☑ 记录', '☐ 再读', 'Image: 一张照片']);
  assert.ok(lines[7].code && lines[7].text === '**literal**');
  assert.ok(lines[8].runs[0].bold && lines[9].text.includes('二'));
  assert.doesNotMatch(lines.map(line => line.text).join(''), /private-/);
  assert.equal(pages[0].images.length, 0);
});

test('Markdown line breaks measure actual styled runs and keep headings off the last line', () => {
  const source = ('正文\n'.repeat(6) + '\n## 小节\n\n- **地图与山路**' + '👩🏽‍🚀一起散步'.repeat(12) + '\n\n').repeat(5);
  const measure = (text, font) => [...new Intl.Segmenter().segment(text)].length * (font.includes('700 ') ? 68 : 38);
  for (const alignment of ['left', 'center', 'right']) {
    const pages = module.layoutCards(module.noteDocument(source), { format: 'square', textSize: 64, alignment }, measure);
    assert.ok(pages.length > 1);
    assert.equal(pages.flatMap(page => page.lines).map(line => line.raw).join(''), source);
    for (const { lines, geometry } of pages) {
      assert.ok(!lines.at(-1).heading);
      for (const line of lines) {
        assert.equal(line.runs.map(run => run.text).join(''), line.text);
        assert.equal(line.width, line.runs.reduce((sum, run) => sum + measure(run.text, run.font), 0));
        assert.ok(line.indent + line.width <= geometry.contentWidth);
        assert.ok(line.y + line.height <= geometry.bottom);
        assert.doesNotMatch(line.text, /^[🏽‍🚀]/u);
      }
    }
  }
});

test('a chat reply keeps its author and inline formatting without promoting bold prose', () => {
  const doc = module.conversationDocument([{id:'a', role:'assistant', agent_name:'Synthetic', text:'**Ready**\nNext step.'}], new Set(['a']));
  const [page] = module.layoutCards(doc, {}, text => text.length * 24);
  assert.equal(page.labels[0].text, 'Synthetic');
  assert.equal(page.lines[0].text, 'Ready');
  assert.equal(page.lines[0].size, page.lines[1].size);
  assert.ok(page.lines[0].runs[0].bold);
});

test('a Markdown heading preserves loose numbered notes and hidden destinations do not shrink a short card', () => {
  const doc = module.noteDocument('**题目**\n\n1.\n**观察**\n2.再看一遍\n\n[说明](https://example.invalid/' + 'x'.repeat(300) + ')');
  const [page] = module.layoutCards(doc, {}, text => text.length * 24);
  assert.equal(module.defaultShareStyle(doc), 'editorial');
  assert.equal(page.geometry.fontSize, 72);
  assert.deepEqual(page.lines.map(line => line.text), ['题目', '1. 观察', '2. 再看一遍', '说明']);
  assert.equal(page.lines.map(line => line.raw).join(''), doc.blocks[0].text);
  doc.blocks[0].text = '新内容';
  assert.equal(module.layoutCards(doc, {}, text => text.length * 24)[0].lines[0].text, '新内容');
});

test('a pasted report has a lead, grouped lists and measured numbers without changing the source', () => {
  const measure = (text, font) => Array.from(text).length * parseInt(font.match(/(\d+)px/)[1]);
  for (const bullet of ['-', '•', '·']) {
    const source = ['这一年，我走了很多条山路。', '', '路上的记录：', bullet + ' 1,234 公里', bullet + ' 82.5% 林地',
      '', '四季：', bullet + ' 3 月开花', bullet + ' 6 月下雨'].join('\r\n');
    const doc = module.noteDocument(source);
    const lines = module.layoutCards(doc, { style: 'paper' }, measure).flatMap(page => page.lines);
    assert.equal(lines[0].heading, 1);
    assert.deepEqual(lines.filter(line => line.section).map(line => line.text), ['路上的记录：', '四季：']);
    assert.deepEqual(lines.flatMap(line => line.runs.filter(run => run.metric).map(run => run.text)), ['1,234', '82.5%']);
    assert.equal(lines.map(line => line.raw).join(''), source);
    assert.equal(module.documentText(doc), source);
    assert.ok(lines.every(line => line.width + line.indent <= 864));
    const reply = module.conversationDocument([{id: 'a', role: 'assistant', text: source}], new Set(['a']));
    assert.ok(module.layoutCards(reply, {}, measure).flatMap(page => page.lines).every(line => !line.heading));
  }
  const quote = module.noteDocument('风停下来，我才听见溪水的声音。');
  const [page] = module.layoutCards(quote, { style: 'editorial' }, measure);
  assert.equal(page.lines.length, 2);
  assert.ok(page.lines.every(line => [...line.text].length >= 5));
  assert.equal(page.lines.map(line => line.raw).join(''), quote.blocks[0].text);
  const [lead] = module.layoutCards(module.noteDocument('一整年，我在山里走了 42 次。'), { style: 'paper' }, measure);
  assert.ok(lead.lines.some(line => line.text.includes('山里')), 'short leads keep Chinese words together');
});

test('photo essays use full-width figures, optional album or individual sheets, without cropping', () => {
  const doc = module.noteDocument('Chapter\n'.repeat(12), { assets: [1, 2, 3].map(n => ({ id: 'photo-' + n, mime_type: 'image/png' })) });
  const figures = doc.blocks[0].images;
  figures.forEach(image => Object.assign(image, { bitmap: {}, width: 900, height: 1200 }));
  const layout = (photoLayout, format = 'auto') => module.layoutCards(doc, { photoLayout, format }, t => t.length * 24);
  assert.equal(module.defaultShareStyle(doc), 'paper');
  const [page] = layout('auto');
  assert.ok(page.images.every(image => image.width === 864 && image.height === 1152 && image.x === 108));
  const [hero, left, right] = layout('grid')[0].images;
  assert.ok(hero.width === 864 && left.y === right.y && left.y > hero.y && left.x < right.x);
  assert.equal(layout('pages').length, 4);
  figures[1].excluded = true;
  const pages = layout('pages', 'square');
  assert.deepEqual(pages.flatMap(page => page.images.map(i => i.id)), ['photo-1', 'photo-3']);
  for (const page of pages.filter(page => page.images.length)) {
    assert.equal(page.lines.length, 0);
    assert.equal(page.images.length, 1);
    const [image] = page.images;
    assert.ok(Math.abs(image.x * 2 + image.width - 1080) <= 1);
    assert.ok(Math.abs(image.width - image.height * .75) < 1);
  }
  doc.blocks[0].text = '';
  assert.equal(module.defaultShareStyle(doc), 'postcard');
  for (const empty of ['', '   ', '\r\n', '\t\n']) {
    doc.blocks[0].text = empty;
    assert.deepEqual(layout('pages').map(p => p.images.length), [1, 1]);
    assert.equal(module.documentText(doc), empty);
  }
  doc.blocks[0].text = 'Caption' + '\n'.repeat(30);
  const [caption, ...images] = layout('pages', 'square');
  assert.equal(caption.lines.map(line => line.raw).join(''), doc.blocks[0].text);
  assert.deepEqual(images.map(p => p.images.length), [1, 1]);
});
