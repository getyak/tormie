import { storyOriginal, storyPrior } from './story-data.mjs';

export const examples = {
  essay: {
    title: 'Slow mornings', prompt: 'What could I photograph this weekend?',
    answer: 'Start with the doorway light, follow the café opening, and finish at the river. Three photographs, your phone, one morning. Keep it for yourself if you like.',
    notes: storyPrior.map((source, index) => [`2026-11-${index ? '05' : '08'}T09:41:00+08:00`, source.text]),
  },
  walk: {
    title: 'The long way home',
    prompt: 'What did I want more of?',
    answer: 'There is a little unclaimed time in these notes. Maybe the useful part is the walk itself, rather than another plan. Does that fit?',
    notes: [
      ['2026-11-11T09:41:00+08:00', 'I took the long way home. No headphones, no shortcut. The light on the buildings was worth the extra fifteen minutes.'],
      ['2026-11-10T18:22:00+08:00', 'A thought on the train: I want to leave a little more of the day unplanned. #everyday'],
      ['2026-11-09T08:10:00+08:00', 'An hour before messages. Just a notebook, a window, and one thing I actually want to make.'],
    ],
  },
  read: {
    title: 'Room for two pages',
    prompt: 'Help me find a small place to start.',
    answer: 'You already named a small beginning: two pages by the window. You could try that once, then decide if you want to make room for more.',
    notes: [
      ['2026-11-11T08:10:00+08:00', 'The light from the window fell on the book I have not finished. I could start with two pages today. #reading'],
      ['2026-11-10T21:16:00+08:00', 'I keep collecting books about attention. Maybe I would like to spend some attention on a book instead.'],
      ['2026-11-08T16:24:00+08:00', 'Leave Friday afternoon open. Read something that has nothing to do with work.'],
    ],
  },
  make: {
    title: 'An idea taking shape',
    prompt: 'What should I keep in this idea?',
    answer: 'These notes point toward a simple starting place: save the thought first, then let the conversation happen when you choose. Your own words can stay the reference.',
    notes: [
      ['2026-11-11T10:32:00+08:00', 'A tool that explains itself every time I open it might be a little too loud. Start with a place to write. #ideas'],
      ['2026-11-10T14:18:00+08:00', 'When building something, first decide what should stay exactly as it was. Interpretations change; original words should stay.'],
      ['2026-11-09T17:05:00+08:00', 'Made a paper bird with uneven wings. It did not need to turn out perfectly to take up the whole afternoon.'],
    ],
  },
};

export function exampleFor(key) { return examples[key] || examples.walk; }

export function seedRecords(key, userID, { story = false } = {}) {
  if (key === 'essay') {
    // In the timed story, the visitor saves the third original during playback.
    const notes = story ? storyPrior : [...storyPrior, storyOriginal];
    return notes.map((source, index) => {
      const date = '2026-11-' + ['08', '05', '14'][index] + 'T09:41:00+08:00';
      return { ...source, user_id: userID, captured_at: date, created_at: date, kind: 'text', assets: [], tags: [], meta: { source: 'website-synthetic-example' } };
    });
  }
  return exampleFor(key).notes.map(([captured_at, text], i) => ({
    id: `63b5a9de-b520-421a-9a73-00000000000${i + 1}`,
    user_id: userID, captured_at, created_at: captured_at,
    text, kind: 'text', version: 1, assets: [], tags: text.match(/#[a-z]+/g) || [], meta: { source: 'website-synthetic-example' },
  }));
}
