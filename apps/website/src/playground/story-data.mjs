export const storyNote = 'I keep thinking about a little photo essay on slow mornings. I have a few walks’ worth of pictures, but no idea where to start. Something I could finish this weekend.';
export const storyPrior = [
  { id: '728b20f0-d7c1-490f-82ee-000000000001', version: 1, title: 'What caught my eye', date: 'Nov 8', text: 'The same walk, three small things: light across the doorway, someone opening a café, the river before the city gets loud.' },
  { id: '728b20f0-d7c1-490f-82ee-000000000002', version: 1, title: 'Keep it small', date: 'Nov 5', text: 'For personal projects: three pictures, my phone, one morning. No new gear. No pressure to post.' },
];
export const storyOriginal = { id: '728b20f0-d7c1-490f-82ee-000000000003', version: 1, title: 'A thought on the way home', date: 'Today', text: storyNote };
export const storyChapters = ['The thought', 'The connection', 'The work', 'The result'];

export function buildStoryPlan(sources, compact = false) {
  if (sources.length !== 3 || sources.some(source => source.version !== 1 || typeof source.text !== 'string')) throw new Error('The example needs its three exact originals.');
  const shots = [
    { title: 'Before the city wakes', text: 'Find the light across a doorway. Stay wide enough to keep the quiet around it.', scene: 'light', source: 1 },
    { title: 'The first small ritual', text: 'A café opening. A hand on the door. One ordinary gesture that says the day has begun.', scene: 'cafe', source: 1 },
    { title: 'A little room to linger', text: 'End at the river. Leave space in the frame, just as you wanted space in the morning.', scene: 'river', source: 1 },
  ];
  const selected = compact ? [shots[0], shots[2]] : shots;
  return {
    title: 'Slow mornings',
    subtitle: compact ? 'Two frames. Ten minutes.' : 'Three photographs. One unhurried morning.',
    shots: selected,
    constraint: 'Your phone. One morning. Nothing to post.',
    sources: sources.map(({ id, version, title, text }) => ({ id, version, title, text })),
    markdown: '# Slow mornings\n\n' + (compact ? 'Two frames. Ten minutes.' : 'Three photographs. One unhurried morning.') + '\n\n' + selected.map((shot, i) => `## ${i + 1}. ${shot.title}\n\n${shot.text}`).join('\n\n') + '\n\nYour phone. One morning. Nothing to post.\n\n## Original sources\n\n' + sources.map((source, i) => `${i + 1}. ${source.title} · version ${source.version}\n   ${source.text}`).join('\n\n') + '\n',
  };
}
