import { citationHref } from '../../../web/card-citation-core.mjs';
import { examples } from './examples.mjs';

// One reading and one optional next step per fictional original, in seed order.
// Only unchanged seed text can use these scripts. Never interpolate a visitor's
// words into assistant Markdown or include them in implicit retrieval.
const readings = {
  walk: [
    { label: 'The walk', topic: /\b(walk\w*|home|light|buildings?|headphones|shortcut|minutes?)\b/,
      reading: 'The extra fifteen minutes felt worth it because you noticed the light on the buildings.',
      step: 'Try the long way home once, without headphones.' },
    { label: 'The train', topic: /\b(train|unplanned|free time|everyday|schedule)\b/,
      reading: 'On the train you wanted to leave a little more of the day unplanned.',
      step: 'Leave one gap in tomorrow’s calendar.' },
    { label: 'Before messages', topic: /\b(hour|messages?|notebook|window|morning)\b/,
      reading: 'You pictured an hour by the window with a notebook before reading messages.',
      step: 'Open the notebook before the inbox.' },
  ],
  read: [
    { label: 'Two pages', topic: /\b(book|pages?|window|reading|unfinished)\b/,
      reading: 'Two pages by the window would get you back into the unfinished book.',
      step: 'Read two pages. Stop there if you like.' },
    { label: 'Attention', topic: /\b(books|attention|collect\w*)\b/,
      reading: 'You noticed how easily collecting books about attention can take the place of reading one.',
      step: 'Pick a book you already own.' },
    { label: 'Friday', topic: /\b(friday|afternoon|work)\b/,
      reading: 'You wanted Friday afternoon free for something unrelated to work.',
      step: 'Keep Friday afternoon open for pleasure reading.' },
  ],
  make: [
    { label: 'A place to write', topic: /\b(tool|write|writing|loud|quiet|ideas?)\b/,
      reading: 'You wanted to open the tool and have a quiet place to write immediately.',
      step: 'Try opening directly into a blank note.' },
    { label: 'Original words', topic: /\b(originals?|words?|interpretations?|preserve|change)\b/,
      reading: 'You wanted your original words to stay available when an interpretation changes.',
      step: 'Show the original alongside the interpretation.' },
    { label: 'Paper bird', topic: /\b(paper|bird|wings?|perfect\w*|afternoon)\b/,
      reading: 'Making the paper bird held your attention all afternoon, even with its uneven wings.',
      step: 'Leave the wings uneven for now.' },
  ],
  essay: [
    { label: 'The walk', topic: /\b(doorway|walk|river|light|cafe)\b/,
      reading: 'Your walk already has a sequence. The doorway catches the light, the café opens, then the river comes into view.',
      step: 'Start with the light across the doorway.' },
    { label: 'Keep it small', topic: /\b(gear|phone|post|limits?|pictures?|morning)\b/,
      reading: 'You set a limit of three pictures on your phone, in one morning, with no pressure to post.',
      step: 'Use your phone and stop after three frames.' },
    { label: 'The idea', topic: /\b(weekend|photo essay|slow mornings)\b/,
      reading: 'You wanted a small photo essay you could finish this weekend.',
      step: 'Pick two photos from a walk you already took.' },
  ],
};

export const originalSource = record => ({
  record_id: record.id, version: record.version, coordinate: 'original_text', quote: record.text,
});

export function sampleReadings(key, seeds) {
  return new Map(seeds.map((record, i) => {
    const source = originalSource(record);
    const script = readings[key][i];
    return [record.id, { ...script, source, link: `[${script.label}](${citationHref(source)})` }];
  }));
}

export function createSampleResponder(key, seeds) {
  const example = examples[key];
  const scripts = sampleReadings(key, seeds);
  const opening = [...scripts.values()].slice(0, key === 'read' ? 1 : key === 'essay' ? 3 : 2);
  const reply = (text, sources = []) => ({ text: 'Scripted example\n\n' + text, sources });
  const noMatch = () => reply(`I couldn’t match that to the sample notes. Try “${example.prompt}”`);

  return function respond(message, previous, records) {
    // The Web client prefixes a quoted reply with >. Match the new question only.
    const question = message.text.replace(/^>.*$/gm, '').trim().toLowerCase()
      .replaceAll('é', 'e').replace(/\s+/g, ' ').replace(/[?.!]$/, '');
    if (!question) return noMatch();
    const correction = /\b(i meant|instead|wrong|actually|not quite|incorrect)\b/.test(question);
    const focus = correction ? question.split('i meant').at(-1).split(/\bnot\b|\binstead of\b/)[0] : question;
    const ordinal = /\b(first|second|third) (note|one)\b/.exec(focus);
    const topics = [...scripts.values()].filter((script, i) =>
      ordinal ? ordinal[1] === ['first', 'second', 'third'][i] : script.topic.test(focus));
    if (correction && !topics.length && !message.sources.length) {
      return reply('Which part should change? Reference the note you mean, then ask again. Your originals are unchanged.');
    }

    const evidence = /^(why|how do you know|where did that come from)$|\b(sources?|quotes?|evidence|exact words|what did i (write|say))\b/.test(question);
    const next = /\b(shorter|simpler|smaller|first step|next|one thing|what should i do|what else)\b/.test(question);
    const essay = key === 'essay' && /^(why these places|make it shorter|show the plan|bring back the cafe|what (could|should|can) i (photograph|shoot)( this weekend)?|turn these thoughts into a small photo essay for this weekend)$/.test(question);
    const prompt = essay || question === example.prompt.toLowerCase().replace(/[?.!]$/, '');
    const overview = prompt || /\b(summari[sz]e|summary|recap|in common|pattern|connect\w*|theme|photo essay|overview)\b/.test(question);
    const discuss = /\b(explain|reflect|think|tell me more|help me understand|meaning)\b/.test(question)
      && /\b(notes?|this|that|it|these|them)\b/.test(question);
    const followUp = !topics.length && !prompt && (evidence || next || discuss || /\b(this|that|it|these)\b/.test(question));
    const prior = followUp && previous?.role === 'assistant' ? previous.sources : [];
    const selected = message.sources.length ? message.sources : prior;
    const available = selected.length ? selected : records.filter(r => r.version === 1 && scripts.has(r.id)).map(originalSource);
    const matches = available.map(source => {
      const script = scripts.get(source.record_id);
      return source.version === 1 && script?.source.quote === source.quote ? script : null;
    }).filter(script => script && (prompt || !topics.length || topics.includes(script)));

    if (!matches.length && selected.length && !topics.length) {
      return reply('Open Sources to read the version you selected. This demo only has written replies for the original sample notes.', selected);
    }
    if (!matches.length || (!topics.length && !overview && !evidence && !next && !discuss && !correction)) return noMatch();

    const complete = opening.every(script => matches.includes(script));
    if (essay && complete) {
      let text = example.answer;
      if (question === 'why these places') text = 'These are the three things that caught your eye on the same walk. They fit the limit you set for yourself, all on one morning with your phone.';
      if (question === 'make it shorter') text = 'Give it ten minutes. Take one photo of the doorway and one by the river. Skip the café this time.';
      return reply(text + '\n\n' + opening.map(s => s.link).join(' · '), opening.map(s => s.source));
    }
    if (overview && !evidence && !next && (prompt || !selected.length) && complete) {
      return reply(example.answer + '\n\n' + opening.map(s => s.link).join(' · '), opening.map(s => s.source));
    }
    const used = matches.slice(0, next ? 1 : 3);
    const lines = used.map(script => {
      const text = evidence ? `“${script.source.quote}”` : next ? script.step : script.reading;
      return `${text} ${script.link}`;
    });
    return reply(lines.join('\n\n'), used.map(script => script.source));
  };
}
