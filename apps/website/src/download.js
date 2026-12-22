const tour = document.querySelector('.tour');
const shot = tour.querySelector('.shot');
const image = shot.querySelector('img');
const frames = {
  agent: [image.alt, tour.querySelector('.caption').textContent],
  notes: ['The Kyoto triptych, timing notes and a three-picture limit saved as separate cards.', 'Three pictures, one morning. Just my phone.'],
  photo: ['The first photograph opened full size in the Web viewer, showing light on a Kyoto doorway.', 'The doorway puts us outside, looking in.'],
};
const choices = tour.querySelector('.choices');
choices.hidden = false;
choices.addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (!button) return;
  const key = button.dataset.view;
  for (const item of choices.children) item.setAttribute('aria-pressed', String(item === button));
  shot.dataset.frame = key;
  shot.href = image.src = '/assets/platforms/' + key + '.webp';
  image.alt = frames[key][0];
  tour.querySelector('.caption').textContent = frames[key][1];
});

const viewer = document.querySelector('.viewer');
const full = viewer.querySelector('img');
for (const link of document.querySelectorAll('.shot')) {
  link.addEventListener('click', event => {
    if (!viewer.showModal || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    full.src = link.href;
    full.alt = link.querySelector('img').alt;
    full.classList.remove('zoomed');
    viewer.showModal();
    viewer.scrollTo(0, 0);
  });
}
viewer.addEventListener('click', event => {
  if (event.target === viewer) viewer.close();
  if (event.target === full) full.classList.toggle('zoomed');
});

const primary = document.querySelector('[data-primary]');
const secondary = document.querySelector('[data-secondary]');
const platform = navigator.userAgentData?.platform || navigator.platform || '';
if (/iPhone|iPad|iPod/.test(platform) || (/Mac/.test(platform) && navigator.maxTouchPoints > 1)) {
  primary.href = secondary.href;
  primary.textContent = 'View on the App Store ↗';
  secondary.href = '#watch';
  secondary.textContent = 'Apple Watch ↓';
} else if (!/Mac/.test(platform)) {
  primary.href = /Win/.test(platform) ? '#windows' : 'https://app.tormie.com/';
  primary.textContent = /Win/.test(platform) ? 'Windows preview ↓' : 'Open Tormie ↗';
  document.querySelector('.quiet').hidden = !/Win/.test(platform);
}
