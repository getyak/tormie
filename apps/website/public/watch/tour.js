const video = document.querySelector('video');
const nav = document.querySelector('nav');
const track = document.querySelector('track[kind=chapters]');
const chapters = track.track;
chapters.mode = 'hidden';
// Chinese subtitles are already part of the picture.
if (/^zh(?:-|$)/i.test(navigator.language)) video.textTracks[0].mode = 'disabled';

function seekFromLink() {
  const match = /^#t=(\d+(?:\.\d+)?)$/.exec(location.hash);
  if (match && Number(match[1]) < video.duration) video.currentTime = Number(match[1]);
}
if (video.readyState) seekFromLink();
else video.addEventListener('loadedmetadata', seekFromLink, { once: true });
window.addEventListener('hashchange', seekFromLink);

function showChapters() {
  const cues = Array.from(chapters.cues);
  const links = cues.map(cue => {
    const seconds = Math.floor(cue.startTime);
    const time = document.createElement('span');
    time.textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const link = document.createElement('a');
    link.href = '#t=' + cue.startTime;
    link.append(time, ' ' + cue.text);
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      history.replaceState(null, '', link.href);
      video.currentTime = cue.startTime;
      video.play().catch(() => video.focus());
    });
    nav.append(link);
    return link;
  });
  nav.hidden = !links.length;
  function highlight() {
    const current = links[cues.indexOf(chapters.activeCues?.[0])];
    nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
    if (!current) return;
    current.setAttribute('aria-current', 'true');
    if (!nav.matches(':hover, :focus-within')) {
      const top = current.getBoundingClientRect().top - nav.getBoundingClientRect().top;
      if (top < 0 || top + current.offsetHeight > nav.clientHeight) nav.scrollTop += top;
    }
  }
  chapters.addEventListener('cuechange', highlight);
  highlight();
}
if (track.readyState === 2) showChapters();
else track.addEventListener('load', showChapters, { once: true });
